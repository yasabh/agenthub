// Play: one page, full window on a desktop; links inside it move between pages;
// with Add comment on, a drag over the page marks the box a comment is about.
import { renderBubbles, visibleComments } from "./comments.js";
import { fileOf, fileUrl, set, state, titleOf } from "./state.js";
import { $, PAGE_W, area, dragBox, playPage, pointOn } from "./ui.js";

let drawing = null; // { rect, start }

/** Scale the 1200px page to the window: smaller in a narrow one, never larger; centred. */
function fitPage() {
  const page = $("page");
  const inner = $("page-inner");
  playPage.scale = Math.min(1, page.clientWidth / PAGE_W);
  inner.style.transform = `scale(${playPage.scale})`;
  inner.style.height = `${page.clientHeight / playPage.scale}px`;
  inner.style.left = `${(page.clientWidth - PAGE_W * playPage.scale) / 2}px`;
}

export function renderViewer() {
  const file = fileOf(state.viewing);
  $("viewer-name").textContent = titleOf(state.viewing);
  $("viewer-name").title = state.viewing;
  $("viewer-gone").hidden = Boolean(file);
  $("page").hidden = !file;
  if (file) fitPage();
  $("viewer-tab").hidden = !file;
  $("page-shield").hidden = !state.commenting;
  $("hint").textContent = state.commenting
    ? "Drag a box over the part to change. Esc goes back to the canvas"
    : "Esc goes back to the canvas";
  // shortcut: boxes sit on the page's first screen; the page scrolling inside its frame
  // is not visible from here (blank origin). Revisit if long pages need boxes lower down.
  const draft = state.draft?.file === state.viewing ? [state.draft] : [];
  const shown = state.pins ? visibleComments() : [];
  const areas = [...shown, ...draft].map((c) => area(c, 1));
  for (const node of areas) node.classList.toggle("open", node.dataset.id === state.open);
  $("page-areas").replaceChildren(...areas);
  renderBubbles(shown);
  if (!file) return;
  $("viewer-tab").href = fileUrl(file);
  if ($("viewer-frame").dataset.src !== fileUrl(file)) {
    $("viewer-frame").src = $("viewer-frame").dataset.src = fileUrl(file);
  }
}

/** play.js in the viewed artifact names the page a click inside it opened. */
function onArtifactMessage(event) {
  if (event.source !== $("viewer-frame").contentWindow) return;
  const file = fileOf(event.data?.artifact);
  if (!file || file.name === state.viewing) return;
  $("viewer-frame").dataset.src = fileUrl(file); // already showing it: no reload
  set({ viewing: file.name, draft: null });
}

function onDown(event) {
  const rect = event.target.getBoundingClientRect();
  drawing = { rect, start: pointOn(event, rect, playPage.scale) };
  event.target.setPointerCapture(event.pointerId);
}

function onMove(event) {
  if (!drawing) return;
  const box = dragBox(drawing.start, event, drawing.rect, playPage.scale);
  set({ draft: { file: state.viewing, ...box, drawing: true } });
}

function onUp(event) {
  if (!drawing) return;
  set({ draft: { file: state.viewing, ...dragBox(drawing.start, event, drawing.rect, playPage.scale) } });
  drawing = null;
  queueMicrotask(() => $("draft-text").focus()); // after the render shows the draft
}

function onKey(event) {
  if (event.key !== "Escape" || !state.viewing) return;
  if (event.target.closest?.("textarea")) return set({ draft: null });
  set({ viewing: null, draft: null }); // the comment button keeps its state on the canvas
}

let barSpot = null; // where the Play bar was dragged to; kept for the next pages

/** In Play the bar sits where it was dragged, else top centre; on the canvas it is the header. */
export function placeBar() {
  const bar = $("bar");
  const moved = Boolean(state.viewing && barSpot);
  bar.style.left = moved ? `${barSpot.x}px` : "";
  bar.style.top = moved ? `${barSpot.y}px` : "";
  bar.style.transform = moved ? "none" : "";
}

function onBarDown(event) {
  if (!state.viewing || event.target.closest("button, a, input, [popover]")) return;
  const bar = $("bar");
  const box = bar.getBoundingClientRect();
  const grab = { x: event.clientX - box.left, y: event.clientY - box.top };
  bar.setPointerCapture(event.pointerId);
  const move = (moveEvent) => {
    // kept fully on screen
    barSpot = {
      x: Math.max(0, Math.min(moveEvent.clientX - grab.x, innerWidth - box.width)),
      y: Math.max(0, Math.min(moveEvent.clientY - grab.y, innerHeight - box.height)),
    };
    placeBar();
  };
  const stop = () => {
    bar.removeEventListener("pointermove", move);
    bar.removeEventListener("pointerup", stop);
  };
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", stop);
}

/** A pin opens its comment's dialog; a second click closes it. */
function onPinClick(event) {
  const id = event.target.closest(".pin") && event.target.closest(".area")?.dataset.id;
  if (id) set({ open: state.open === id ? null : id });
}

export function bindViewer() {
  $("page-areas").addEventListener("click", onPinClick);
  // a resized window re-fits the page; boxes and dialogs move with it inside the layer
  new ResizeObserver(() => { if (state.viewing) fitPage(); }).observe($("page"));
  $("bar").addEventListener("pointerdown", onBarDown);
  $("back").addEventListener("click", () => set({ viewing: null, draft: null }));
  const shield = $("page-shield");
  shield.addEventListener("pointerdown", onDown);
  shield.addEventListener("pointermove", onMove);
  shield.addEventListener("pointerup", onUp);
  document.addEventListener("keydown", onKey);
  window.addEventListener("message", onArtifactMessage);
}
