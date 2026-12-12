// Artifact canvas. Modules, imported one way only:
//   state.js (state, set, rules) <- ui.js (DOM helpers) <- data.js (API)
//   <- canvas.js, comments.js, viewer.js (views) <- app.js (render, start)
import { bindCanvas, dragging, fitAll, renderCanvas } from "./canvas.js";
import { bindComments, draggingBubble, renderComments } from "./comments.js";
import { load, pausePollsWhile } from "./data.js";
import {
  POLL_MS, SIZES, currentProject, projectLabel, projectOf, projects, set, setProject, setSize, state, subscribe,
  titleOf,
} from "./state.js";
import { $, el, svgIcon } from "./ui.js";
import { bindViewer, placeBar, renderHint, renderViewer } from "./viewer.js";

const CHECK = "M5 12l5 5 9-10";

function renderProjects() {
  const current = currentProject();
  $("project-name").textContent = current ? projectLabel(current) : "No projects";
  $("project-menu").replaceChildren(...projects().map((name) => {
    const item = el("button", { type: "button", textContent: projectLabel(name) });
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(name === current));
    item.dataset.project = name;
    if (name === current) item.append(svgIcon(CHECK));
    return item;
  }));
}

/** The address names the project and the page in Play (see state.js), so a reload or a
 * shared link comes back to the same spot. */
function syncLink() {
  const project = state.viewing ? projectOf(state.viewing) : currentProject();
  if (!project) return; // no files yet
  const base = state.viewing?.replace(/\.html$/, "");
  const screen = base && (base === project ? base : base.slice(project.length + 1));
  const link = ["/canvas", ...[project, screen].filter(Boolean).map(encodeURIComponent)].join("/");
  if (location.pathname + location.search !== link) history.replaceState(null, "", link);
}

const NOTICE_MS = 8000;
let noticeSeen = null; // project -> notice id this tab already showed; null until the first board
let since = Date.now() / 1000; // files changed after this count as updated

/** Claude changed mockups of the project on screen (canvas_open on an open tab): a toast,
 * and an Updated tag on each changed frame until it is opened in Play. */
function checkNotice() {
  if (!state.loaded) return;
  const project = state.viewing ? projectOf(state.viewing) : currentProject();
  const notice = state.notices[project];
  if (noticeSeen === null) noticeSeen = Object.fromEntries(
    Object.entries(state.notices).map(([name, n]) => [name, n.id])); // older ones are not news
  if (!notice || noticeSeen[project] === notice.id) return;
  noticeSeen[project] = notice.id;
  const changed = state.files.filter((f) => projectOf(f.name) === project && f.mtime > since)
    .map((f) => f.name);
  since = notice.at;
  if (!changed.length) return;
  set({ updated: [...new Set([...state.updated, ...changed])] });
  const names = changed.slice(0, 2).map(titleOf).join(", ") + (changed.length > 2 ? ` and ${changed.length - 2} more` : "");
  const close = el("button", { type: "button", className: "btn small", textContent: "Close" });
  const toast = el("div", { className: "toast" }, [`Claude updated ${names}`, close]);
  close.addEventListener("click", () => toast.remove());
  $("toasts").append(toast);
  setTimeout(() => toast.remove(), NOTICE_MS);
}

/** The tab says what it shows: the page in Play, else the project. */
function renderTitle() {
  const project = currentProject();
  const name = state.viewing ? titleOf(state.viewing) : project && projectLabel(project);
  document.title = name ? `${name} · Artifacts` : "Artifacts";
}

function render() {
  syncLink();
  checkNotice();
  renderTitle();
  if (state.viewing && state.updated.includes(state.viewing)) {
    state.updated = state.updated.filter((name) => name !== state.viewing); // seen now
  }
  const viewing = Boolean(state.viewing);
  document.body.classList.toggle("viewing", viewing);
  $("offline").hidden = !state.offline;
  $("error").hidden = !state.error;
  $("error").textContent = state.error;
  for (const button of $("sizes").children) {
    button.setAttribute("aria-pressed", String(button.dataset.size === state.size));
  }
  renderComments();
  renderHint();
  placeBar();
  if (viewing) return renderViewer();
  renderProjects();
  renderCanvas();
}

/** A menu opens under its button, on the button's side of the screen
 * (a popover lands mid-screen by default). */
function placeUnder(button) {
  return (event) => {
    if (event.newState !== "open") return;
    const box = button.getBoundingClientRect();
    const fromRight = box.left > window.innerWidth / 2;
    event.target.style.inset = fromRight
      ? `${box.bottom + 6}px ${window.innerWidth - box.right}px auto auto`
      : `${box.bottom + 6}px auto auto ${box.left}px`;
  };
}

function pickProject(event) {
  const name = event.target.closest("button")?.dataset.project;
  if (!name) return;
  $("project-menu").hidePopover();
  setProject(name);
  $("filter").value = "";
  fitAll();
}

/** One size for the canvas and Play; the canvas re-fits its frames to the new shape. */
function pickSize(event) {
  const size = event.target.closest("button")?.dataset.size;
  if (!SIZES[size] || size === state.size) return;
  setSize(size);
  if (!state.viewing) fitAll();
}

function bindHandlers() {
  bindCanvas();
  bindComments();
  bindViewer();
  $("project-menu").addEventListener("toggle", placeUnder($("project-button")));
  $("comment-menu").addEventListener("toggle", placeUnder($("comment-more")));
  $("project-menu").addEventListener("click", pickProject);
  $("sizes").addEventListener("click", pickSize);
  window.addEventListener("unhandledrejection", (event) => {
    set({ error: String(event.reason?.message ?? event.reason) });
  });
}

function start() {
  subscribe(render);
  pausePollsWhile(() => dragging() || draggingBubble());
  bindHandlers();
  render();
  load().then(fitAll); // the first open shows every frame
  // Polls for good: new and changed files must show without a reload.
  setInterval(load, POLL_MS);
}

start();
