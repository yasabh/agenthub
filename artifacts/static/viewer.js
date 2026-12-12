// Play: one page at the picked size; links inside it move between pages;
// with Add comment on, a drag over the page marks the box a comment is about.
import { renderBubbles, visibleComments } from "./comments.js";
import { fileOf, fileUrl, pageSize, set, state, titleOf } from "./state.js";
import { $, dragBox, onScreen, playPage, pointOn } from "./ui.js";

let drawing = null; // { rect, start }

const DEVICE_TOP = 64; // under the floating Play bar
const DEVICE_TOP_NARROW = 12; // a narrow screen has its bar above the page
const DEVICE_BOTTOM = 34; // above the hint

/** Lay the page out at the picked size and scale it to the window: smaller when it does not
 * fit, never larger; centred. A desktop page fills the height and scrolls inside; a tablet
 * or phone page is drawn whole, as a device. */
function fitPage() {
  const page = $("page");
  const inner = $("page-inner");
  const { w, h } = pageSize();
  const device = state.size !== "desktop";
  const top = device ? (matchMedia("(min-width: 701px)").matches ? DEVICE_TOP : DEVICE_TOP_NARROW) : 0;
  const room = page.clientHeight - top - DEVICE_BOTTOM;
  playPage.scale = Math.min(1, page.clientWidth / w, device ? room / h : 1);
  inner.classList.toggle("device", device);
  inner.style.transform = `scale(${playPage.scale})`;
  inner.style.setProperty("--unscale", String(1 / playPage.scale)); // pins and dialogs keep their size
  inner.style.width = `${w}px`;
  inner.style.height = `${device ? h : page.clientHeight / playPage.scale}px`;
  inner.style.left = `${(page.clientWidth - w * playPage.scale) / 2}px`;
  inner.style.top = `${top}px`;
}

export function renderViewer() {
  const file = fileOf(state.viewing);
  $("viewer-name").textContent = titleOf(state.viewing);
  $("viewer-name").title = state.viewing;
  $("viewer-gone").hidden = Boolean(file) || !state.loaded;
  $("page").hidden = !file;
  if (file) fitPage();
  $("viewer-tab").hidden = !file;
  $("page-shield").hidden = !state.commenting;
  if (!state.commenting || state.draft) $("page-shield").classList.remove("pass");
  $("page-inner").classList.remove("scrolling");
  // the comment being edited shows as the draft instead
  const shown = state.pins ? visibleComments().filter((c) => c.id !== state.draft?.edit)
    .map((c) => (anchors.has(c.id) ? { ...c, ...anchors.get(c.id) } : c)) : [];
  sendBoxes(shown);
  renderBubbles(shown.map(onScreen).filter(inFrame));
  if (!file) return;
  $("viewer-tab").href = fileUrl(file);
  if ($("viewer-frame").dataset.src !== fileUrl(file)) {
    Object.assign(playPage, { scrollX: 0, scrollY: 0 }); // until the new page reports
    $("viewer-frame").src = $("viewer-frame").dataset.src = fileUrl(file);
  }
}

let sentBoxes = ""; // what the page in the frame draws now
// comment id -> { x, y, w, h }: where play.js found a comment's quoted text on the page now
const anchors = new Map();

/** The boxes go to play.js, which draws them on the page itself: they scroll with it. */
function sendBoxes(shown) {
  const draft = state.draft?.file === state.viewing ? [state.draft] : [];
  const boxes = [...shown, ...draft].map(({ id, number, x, y, w, h, quote }) => (
    { id, number, x, y, w, h, quote: number ? quote : undefined, open: Boolean(id) && id === state.open }));
  const theme = getComputedStyle(document.body);
  const colors = { accent: theme.getPropertyValue("--accent"),
    wash: theme.getPropertyValue("--accent-wash"), accentText: theme.getPropertyValue("--accent-text") };
  const message = { boxes, colors, unscale: 1 / playPage.scale };
  const key = JSON.stringify(message);
  if (key === sentBoxes) return;
  sentBoxes = key;
  $("viewer-frame").contentWindow.postMessage(message, "*");
}

/** A dialog whose box scrolled fully out of the frame is not shown. */
const inFrame = (comment) => comment.y + comment.h > 0 && comment.y < $("page-inner").offsetHeight;

let settle = 0;
const SETTLE_MS = 150; // after the last scroll, the dialogs come back at their new spots

/** The boxes scroll with the page; the dialogs, outside it, would trail behind, so they
 * hide while it scrolls. */
function followScroll() {
  $("page-inner").classList.add("scrolling");
  clearTimeout(settle);
  settle = setTimeout(() => set({}), SETTLE_MS);
}

/** A box drawn on the frame, stored against the whole page. Scroll can be a fraction (display
 * scaling on Windows); the server takes whole pixels. */
const onPage = (box) => ({
  ...box, x: Math.round(box.x + playPage.scrollX), y: Math.round(box.y + playPage.scrollY),
});

/** play.js in the viewed artifact names the page a click inside it opened, how far it is
 * scrolled, and a pin clicked on it (its dialog opens; a second click closes it). */
function onArtifactMessage(event) {
  if (event.source !== $("viewer-frame").contentWindow) return;
  const { artifact, scrollX, scrollY, loaded, pin, overText, overPin, selected, element, anchored } = event.data ?? {};
  if (Number.isFinite(scrollX) && Number.isFinite(scrollY)) Object.assign(playPage, { scrollX, scrollY });
  if (anchored && typeof anchored === "object") return followQuotes(anchored);
  if (element) return describeDraft(element);
  if (selected) return commentOnSelection(selected);
  if (typeof overText === "boolean") return passToText(overText);
  if (typeof overPin === "boolean") return passToText(overPin); // a pin is clicked through, like text
  if (loaded) { sentBoxes = ""; anchors.clear(); } // a fresh page draws nothing yet
  if (typeof pin === "string") return set({ open: state.open === pin ? null : pin });
  const file = fileOf(artifact);
  if (!file) return;
  if (file.name === state.viewing) return loaded ? set({}) : followScroll();
  $("viewer-frame").dataset.src = fileUrl(file); // already showing it: no reload
  set({ viewing: file.name, draft: null });
}

/** play.js found quoted text in a new spot (the page changed since the comment): the box
 * and its dialog go there. */
function followQuotes(anchored) {
  for (const [id, box] of Object.entries(anchored)) {
    if ([box?.x, box?.y, box?.w, box?.h].every(Number.isFinite)) anchors.set(id, { x: box.x, y: box.y, w: box.w, h: box.h });
  }
  set({});
}

const TIP_OFFSET = 14; // the cursor tip sits below and right of the pointer

/** While drawing is on and no box is being drawn or written, the tip follows the pointer. */
function moveTip(event) {
  const tip = $("cursor-tip");
  tip.hidden = Boolean(drawing || state.draft);
  tip.style.left = `${event.clientX + TIP_OFFSET}px`;
  tip.style.top = `${event.clientY + TIP_OFFSET}px`;
}

/** While drawing is on, the layer over the page catches the wheel: play.js scrolls it. */
function onShieldWheel(event) {
  event.preventDefault();
  const by = { x: event.deltaX / playPage.scale, y: event.deltaY / playPage.scale };
  $("viewer-frame").contentWindow.postMessage({ scrollBy: by }, "*");
}

/** Over plain text the layer lets the pointer through, so the text can be selected. */
function passToText(on) {
  const pass = on && state.commenting && !drawing && !state.draft;
  $("page-shield").classList.toggle("pass", pass);
  if (pass) $("cursor-tip").hidden = true;
}

const PAD_PX = 3; // the comment box sits just around the selected text

/** Text selected while commenting: a new comment on the box around it. */
function commentOnSelection(box) {
  passToText(false);
  if (!state.commenting || state.draft || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) return;
  const area = { x: box.x - PAD_PX, y: box.y - PAD_PX, w: box.w + 2 * PAD_PX, h: box.h + 2 * PAD_PX };
  const quote = typeof box.quote === "string" ? box.quote : undefined;
  set({ draft: { file: state.viewing, ...onPage(area), w: Math.round(area.w), h: Math.round(area.h), quote } });
  queueMicrotask(() => $("draft-text").focus()); // after the render shows the draft
}

/** While drawing is on, ask play.js whether the pointer is over text (it answers overText). */
function askText(event) {
  if (drawing || state.draft) return;
  const at = pointOn(event, event.target.getBoundingClientRect(), playPage.scale);
  $("viewer-frame").contentWindow.postMessage({ hit: at }, "*");
}

function onDown(event) {
  $("cursor-tip").hidden = true;
  const rect = event.target.getBoundingClientRect();
  drawing = { rect, start: pointOn(event, rect, playPage.scale) };
  event.target.setPointerCapture(event.pointerId);
}

function onMove(event) {
  if (!drawing) return;
  const box = onPage(dragBox(drawing.start, event, drawing.rect, playPage.scale));
  set({ draft: { file: state.viewing, ...box, drawing: true } });
}

/** play.js named the element a drawn box sits on: it goes with the comment. */
function describeDraft({ selector, html }) {
  if (!state.draft || state.draft.edit || state.draft.quote) return;
  if (typeof selector !== "string" || typeof html !== "string") return;
  state.draft.element = { selector, html }; // no render needed: only saveDraft reads it
}

function onUp(event) {
  if (!drawing) return;
  const frameBox = dragBox(drawing.start, event, drawing.rect, playPage.scale);
  set({ draft: { file: state.viewing, ...onPage(frameBox) } });
  $("viewer-frame").contentWindow.postMessage({ describe: frameBox }, "*");
  drawing = null;
  queueMicrotask(() => $("draft-text").focus()); // after the render shows the draft
}

/** What the bottom line in Play tells you; while drawing, the cursor tip says it instead. */
export function renderHint() {
  $("hint").textContent = state.viewing && !state.commenting ? "Esc goes back to the canvas" : "";
  if (!state.commenting || !state.viewing) $("cursor-tip").hidden = true;
}

/** Esc steps back one level: the draft, then drawing, then the canvas. */
function onKey(event) {
  if (event.key !== "Escape" || !state.viewing) return;
  if ($("shot-view").open) return; // Esc closes the picture first, by itself
  if (event.target.closest?.("textarea")) return set({ draft: null });
  if (state.commenting) return set({ commenting: false, draft: null });
  set({ viewing: null, draft: null });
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

export function bindViewer() {
  // a resized window re-fits the page and places the dialogs again at their new size
  new ResizeObserver(() => { if (state.viewing) set({}); }).observe($("page"));
  $("bar").addEventListener("pointerdown", onBarDown);
  $("back").addEventListener("click", () => set({ viewing: null, draft: null }));
  const shield = $("page-shield");
  shield.addEventListener("pointerdown", onDown);
  shield.addEventListener("pointermove", onMove);
  shield.addEventListener("pointermove", moveTip);
  shield.addEventListener("pointermove", askText);
  shield.addEventListener("pointerleave", () => { $("cursor-tip").hidden = true; });
  shield.addEventListener("pointerup", onUp);
  shield.addEventListener("wheel", onShieldWheel, { passive: false });
  document.addEventListener("keydown", onKey);
  window.addEventListener("message", onArtifactMessage);
}
