// Artifact canvas. Modules, imported one way only:
//   state.js (state, set, rules) <- ui.js (DOM helpers) <- data.js (API)
//   <- canvas.js, comments.js, viewer.js (views) <- app.js (render, start)
import { bindCanvas, dragging, fitAll, renderCanvas } from "./canvas.js";
import { bindComments, draggingBubble, renderComments } from "./comments.js";
import { load, pausePollsWhile } from "./data.js";
import { POLL_MS, currentProject, projects, set, setProject, state, subscribe } from "./state.js";
import { $, el, svgIcon } from "./ui.js";
import { bindViewer, placeBar, renderViewer } from "./viewer.js";

const CHECK = "M5 12l5 5 9-10";

function renderProjects() {
  const current = currentProject();
  $("project-name").textContent = current ?? "No projects";
  $("project-menu").replaceChildren(...projects().map((name) => {
    const item = el("button", { type: "button", textContent: name });
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(name === current));
    item.dataset.project = name;
    if (name === current) item.append(svgIcon(CHECK));
    return item;
  }));
}

function render() {
  const viewing = Boolean(state.viewing);
  document.body.classList.toggle("viewing", viewing);
  $("offline").hidden = !state.offline;
  $("error").hidden = !state.error;
  $("error").textContent = state.error;
  renderComments();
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
  history.replaceState(null, "", `?project=${encodeURIComponent(name)}`); // the address is a link
  $("filter").value = "";
  fitAll();
}

function bindHandlers() {
  bindCanvas();
  bindComments();
  bindViewer();
  $("project-menu").addEventListener("toggle", placeUnder($("project-button")));
  $("comment-menu").addEventListener("toggle", placeUnder($("comment-more")));
  $("project-menu").addEventListener("click", pickProject);
  window.addEventListener("unhandledrejection", (event) => {
    set({ error: String(event.reason?.message ?? event.reason) });
  });
}

function start() {
  subscribe(render);
  pausePollsWhile(() => dragging() || draggingBubble());
  bindHandlers();
  render();
  load();
  // Polls for good: new and changed files must show without a reload.
  setInterval(load, POLL_MS);
}

start();
