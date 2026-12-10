// Play: one page, full window on a desktop; links inside it move between pages;
// with Add comment on, a drag over the page marks the box a comment is about.
import { visibleComments } from "./comments.js";
import { fileOf, fileUrl, set, state, titleOf } from "./state.js";
import { $, area, dragBox, pointOn } from "./ui.js";

let drawing = null; // { rect, start }

export function renderViewer() {
  const file = fileOf(state.viewing);
  $("viewer-name").textContent = titleOf(state.viewing);
  $("viewer-name").title = state.viewing;
  $("viewer-gone").hidden = Boolean(file);
  $("page").hidden = !file;
  $("viewer-tab").hidden = !file;
  $("page-shield").hidden = !state.commenting;
  $("hint").textContent = state.commenting
    ? "Drag a box over the part to change. Esc goes back to the canvas"
    : "Esc goes back to the canvas";
  // shortcut: boxes sit on the page's first screen; the page scrolling inside its frame
  // is not visible from here (blank origin). Revisit if long pages need boxes lower down.
  const draft = state.draft?.file === state.viewing ? [state.draft] : [];
  const shown = state.pins ? visibleComments() : [];
  $("page-areas").replaceChildren(...[...shown, ...draft].map((c) => area(c, 1)));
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
  drawing = { rect, start: pointOn(event, rect, 1) };
  event.target.setPointerCapture(event.pointerId);
}

function onMove(event) {
  if (!drawing) return;
  set({ draft: { file: state.viewing, ...dragBox(drawing.start, event, drawing.rect, 1) } });
}

function onUp(event) {
  if (!drawing) return;
  set({ draft: { file: state.viewing, ...dragBox(drawing.start, event, drawing.rect, 1) } });
  drawing = null;
  $("draft-text").focus();
}

function onKey(event) {
  if (event.key !== "Escape" || !state.viewing) return;
  if (event.target.closest?.("textarea")) return set({ draft: null });
  set({ viewing: null, draft: null, commenting: false });
}

export function bindViewer() {
  $("back").addEventListener("click", () => set({ viewing: null, draft: null, commenting: false }));
  const shield = $("page-shield");
  shield.addEventListener("pointerdown", onDown);
  shield.addEventListener("pointermove", onMove);
  shield.addEventListener("pointerup", onUp);
  document.addEventListener("keydown", onKey);
  window.addEventListener("message", onArtifactMessage);
}
