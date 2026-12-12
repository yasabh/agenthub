// Comments live in Play: a dialog per comment beside its box, the draft form, Resolve
// with Undo, hide and show. Each belongs to the page size it was made at.
import { post } from "./data.js";
import {
  PLAY_START, ago, openComments, set, setListOpen, setSize, state, titleOf,
} from "./state.js";
import { $, el, onScreen, playPage } from "./ui.js";

/** The open comments of the page on screen, at the current size. */
export const visibleComments = () => openComments().filter((c) => c.file === state.viewing);

function resolveButton(id) {
  const button = el("button", { type: "button", className: "btn small", textContent: "Resolve" });
  button.dataset.id = id;
  return button;
}

export function renderComments() {
  const comments = visibleComments();
  $("comment").setAttribute("aria-pressed", String(state.commenting));
  $("comment-count").textContent = comments.length;
  $("comment-count").hidden = comments.length === 0;
  $("comment").setAttribute("aria-label", `Add comment, ${comments.length} open`);
  $("toggle-pins").textContent = state.pins ? "Hide comment pins" : "Show comment pins";
  if (!state.viewing) renderCommentList();
  const editing = Boolean(state.draft?.edit);
  $("draft-label").textContent = editing ? "Edit comment" : "New comment";
  if (wasEditing && !editing) $("draft-text").value = ""; // the old text is not a new comment's
  wasEditing = editing;
  // the form shows once the pointer is released, not while the box is still being drawn
  $("draft").hidden = !state.draft || Boolean(state.draft.drawing);
  if (state.viewing && state.draft && !$("draft").hidden) placeBubble($("draft"), onScreen(state.draft));
}

let wasEditing = false; // the draft form held a comment being edited

/** Edit uses the draft form on the comment's own box, filled with its text. */
function startEdit(id) {
  const comment = openComments().find((c) => c.id === id);
  if (!comment) return;
  const { file, x, y, w, h } = comment;
  $("draft-text").value = comment.text;
  set({ draft: { file, x, y, w, h, edit: id }, open: null });
  queueMicrotask(() => $("draft-text").focus());
}

const SIZE_NAMES = { desktop: "Desktop", tablet: "Tablet", phone: "Phone" };

let listKey = ""; // what the comment list shows now

/** The canvas list: every open comment of the project, all sizes, to read and jump to. */
function renderCommentList() {
  const all = openComments(null);
  const toReview = all.filter((c) => c.revised);
  const reviewing = state.reviewOnly && toReview.length > 0;
  $("review-filter").hidden = toReview.length === 0;
  $("review-filter").textContent = `To review (${toReview.length})`;
  $("review-filter").setAttribute("aria-pressed", String(reviewing));
  const listed = reviewing ? toReview : all;
  $("list-count").textContent = all.length;
  $("list-count").hidden = all.length === 0;
  $("list-button").setAttribute("aria-label", `Comments, ${all.length} open`);
  $("list-button").setAttribute("aria-pressed", String(state.listOpen));
  $("comment-list").hidden = !state.listOpen;
  $("list-title").textContent = all.length
    ? `${all.length} open comment${all.length === 1 ? "" : "s"}` : "No open comments";
  // rebuilt only when something in it changes: a rebuild every poll drops the hover
  const key = JSON.stringify(listed.map((c) => [c.id, c.number, c.file, c.size, c.text, c.revised,
    titleOf(c.file), ago(Date.parse(c.created) / 1000)]));
  if (key === listKey) return;
  listKey = key;
  $("list-items").replaceChildren(...listed.map((c) => {
    const item = el("button", { type: "button", className: "item" }, [
      el("span", { className: "pin", textContent: c.number }),
      el("span", { className: "item-body" }, [
        el("span", { className: "row" }, [
          el("span", { className: "ellipsis name", textContent: titleOf(c.file) }),
          el("span", { className: "tag", textContent: SIZE_NAMES[c.size] }),
          el("span", { className: "grow" }),
          el("span", { className: "muted small", textContent: ago(Date.parse(c.created) / 1000) }),
        ]),
        el("span", { className: "item-text", textContent: c.text }),
        ...(c.revised ? [revisedNote(c)] : []),
      ]),
    ]);
    Object.assign(item.dataset, { id: c.id, file: c.file, size: c.size });
    return item;
  }));
}

/** A comment opens in Play on its page, at its size, with its dialog open. */
function openInPlay({ id, file, size }) {
  if (size !== state.size) setSize(size);
  set({ viewing: file, ...PLAY_START, open: id });
}

function onListClick(event) {
  const item = event.target.closest(".item");
  if (item) openInPlay(item.dataset);
}

/** Next: the revised comment after this one, on any page or size; after the last, the first. */
function openNextRevised(id) {
  const revised = openComments(null).filter((c) => c.revised);
  const index = revised.findIndex((c) => c.id === id);
  openInPlay(revised[(index + 1) % revised.length]);
}

async function saveDraft(event) {
  event.preventDefault();
  const { file, x, y, w, h, edit, quote, element } = state.draft;
  const text = $("draft-text").value;
  if (edit) await post("/api/comments/edit", { id: edit, text });
  else await post("/api/comments", { file, size: state.size, x, y, w, h, text, quote, element });
  $("draft-text").value = "";
  set({ draft: null });
}

const UNDO_MS = 5000; // keep in step with the toast-bar animation in app.css
const waiting = new Map(); // comment id -> its toast and timers, while Undo is still possible

/** Resolve hides the comment at once but saves after UNDO_MS, so Undo can take it back.
 * Each resolve gets its own toast; several stack. Closing the tab before then asks first. */
function resolveLater(id) {
  if (waiting.has(id)) return;
  const number = openComments().find((c) => c.id === id)?.number;
  const count = el("span", { className: "toast-count muted small" });
  const undo = el("button", { type: "button", className: "btn small", textContent: "Undo" });
  undo.dataset.id = id;
  const toast = el("div", { className: "toast" }, [
    `Comment ${number} resolved`, count, undo, el("span", { className: "toast-bar" }),
  ]);
  $("toasts").append(toast);
  const end = Date.now() + UNDO_MS;
  const tick = () => { count.textContent = `${Math.max(0, Math.ceil((end - Date.now()) / 1000))}s`; };
  tick();
  waiting.set(id, {
    toast, ticker: setInterval(tick, 250), timer: setTimeout(() => sendResolve(id), UNDO_MS),
  });
  set({ resolving: [...state.resolving, id], open: null });
}

/** Its toast and timers go; the comment stays hidden until the caller decides. */
function stopWaiting(id) {
  const entry = waiting.get(id);
  clearTimeout(entry.timer);
  clearInterval(entry.ticker);
  entry.toast.remove();
  waiting.delete(id);
}

const stopHiding = (id) => set({ resolving: state.resolving.filter((other) => other !== id) });

function sendResolve(id) {
  stopWaiting(id);
  // kept hidden until the reload after the save, so it never flashes back
  post("/api/comments/resolve", { id }).finally(() => stopHiding(id));
}

function onUndo(event) {
  const id = event.target.closest("button")?.dataset.id;
  if (!id) return;
  stopWaiting(id);
  stopHiding(id);
}

const BUBBLE_GAP = 12;
const PIN_ROOM = 24; // the pin stands this far above its box, in screen pixels
const HINT_ROOM = 48; // the Play hint and the Undo toast sit in this strip at the bottom

/** Play: one dialog per comment. All open while none of them overlap or the comment button
 * is on; else only the one whose pin was clicked, so a busy page is not buried. */
export function renderBubbles(comments) {
  const nodes = comments.map(bubbleFor);
  $("page-bubbles").replaceChildren(...nodes);
  const spots = nodes.map((node, index) => movedSpot(node) ?? placeBubble(node, comments[index]));
  for (const node of nodes) node.style.zIndex = String(BUBBLE_Z + raised.indexOf(node.dataset.id) + 1);
  const allFit = !spots.some((spot, index) => spots.slice(index + 1).some((other) => overlap(spot, other)));
  // a few always fit once spread out; the comment button or Show all opens any number
  const allOpen = !state.hideDialogs
    && (allFit || comments.length <= FEW_COMMENTS || state.commenting || state.showAll);
  dialogsAllOpen = allOpen && comments.length > 0;
  $("toggle-all").textContent = dialogsAllOpen ? "Hide all comments" : "Show all comments";
  if (allOpen && !allFit) {
    // each takes the first free side of its own box, so few need pushing down
    const taken = [];
    nodes.forEach((node, index) => {
      spots[index] = movedSpot(node) ?? placeBubble(node, comments[index], taken);
      taken.push(spots[index]);
    });
    spreadOut(nodes, spots);
  }
  nodes.forEach((node, index) => {
    node.hidden = !allOpen && comments[index].id !== state.open;
    node.querySelector(".close").hidden = allOpen; // all open: nothing to close one by one
  });
}

// A dialog dragged aside stays there and a tapped one stays on top, for this visit only.
const BUBBLE_Z = 3;
const moved = new Map(); // comment id -> { left, top }, top against the whole page
let raised = []; // comment ids, the last one on top
let bubbleDrag = null; // { node, startX, startY, left, top }
export const draggingBubble = () => bubbleDrag !== null;

const EDGE = 8; // a dialog stays this far inside the window, in screen pixels

/** Where a dialog may sit across, in page pixels: the whole window, so beside a narrow
 * tablet or phone page it may stand outside the page. */
function across() {
  const inner = $("page-inner");
  const scale = playPage.scale;
  return { min: (EDGE - inner.offsetLeft) / scale, max: ($("page").clientWidth - inner.offsetLeft - EDGE) / scale };
}

/** A dialog keeps its screen size on a scaled page, so in page pixels it is bigger. */
const sizeOf = (node) => ({
  width: node.offsetWidth / playPage.scale, height: node.offsetHeight / playPage.scale,
});

/** The spot a dialog was dragged to, applied to it; null if it was never moved. */
function movedSpot(node) {
  const spot = moved.get(node.dataset.id);
  if (!spot) return null;
  const top = spot.top - playPage.scrollY; // it scrolls with the page, like its box
  node.style.left = `${spot.left}px`;
  node.style.top = `${top}px`;
  const { width, height } = sizeOf(node);
  return { left: spot.left, top, right: spot.left + width, bottom: top + height };
}

function onBubbleDown(event) {
  const node = event.target.closest(".bubble");
  if (!node) return;
  raised = [...raised.filter((id) => id !== node.dataset.id), node.dataset.id];
  node.style.zIndex = String(BUBBLE_Z + raised.length);
  if (event.target.closest("button")) return;
  bubbleDrag = { node, startX: event.clientX, startY: event.clientY,
    left: node.offsetLeft, top: node.offsetTop };
  node.setPointerCapture(event.pointerId);
}

function onBubbleMove(event) {
  if (!bubbleDrag) return;
  const { node, startX, startY, left, top } = bubbleDrag;
  const scale = playPage.scale; // screen pixels to page pixels
  const { width, height } = sizeOf(node);
  const spot = {
    left: Math.max(across().min, Math.min(left + (event.clientX - startX) / scale, across().max - width)),
    top: Math.max(0, Math.min(top + (event.clientY - startY) / scale,
      $("page-inner").offsetHeight - height)) + playPage.scrollY,
  };
  moved.set(node.dataset.id, spot);
  movedSpot(node);
}

/** Claude marked it done: its note, to check before Resolve or send back with Not yet. */
const revisedNote = (comment) => el("p", { className: "revised small" }, [
  el("span", { className: "tag revised-tag", textContent: "Revised" }), comment.revised.note ?? "",
]);

function editButton(id) {
  const button = el("button", { type: "button", className: "btn small", textContent: "Edit" });
  button.dataset.edit = id;
  return button;
}

function nextButton(id) {
  const button = el("button", { type: "button", className: "btn small", textContent: "Next" });
  button.dataset.next = id;
  return button;
}

function notYetButton(id) {
  const button = el("button", { type: "button", className: "btn small", textContent: "Not yet" });
  button.dataset.notYet = id;
  return button;
}

const reviewCount = () => openComments(null).filter((c) => c.revised).length;

/** The picture of a drawn box, small; a click opens it big. */
function shotButton(comment) {
  const button = el("button", { type: "button", className: "shot", title: "Open the picture" },
    [el("img", { src: `/${comment.shot}`, alt: "Picture of the commented area" })]);
  button.dataset.shot = comment.shot;
  return button;
}

function openShot(shot) {
  $("shot-view").querySelector("img").src = `/${shot}`;
  $("shot-view").showModal();
}

function bubbleFor(comment) {
  const close = el("button", { type: "button", className: "btn small close", textContent: "Close" });
  const revised = Boolean(comment.revised);
  const review = revised ? [notYetButton(comment.id)] : [];
  const next = revised && reviewCount() > 1 ? [nextButton(comment.id)] : [];
  const node = el("div", { className: "card bubble" }, [
    el("div", { className: "row" }, [
      el("span", { className: "pin", textContent: comment.number }),
      el("span", { className: "grow" }),
      el("span", { className: "muted small", textContent: ago(Date.parse(comment.created) / 1000) }),
    ]),
    el("p", { className: "text", textContent: comment.text }),
    ...(comment.shot ? [shotButton(comment)] : []),
    ...(revised ? [revisedNote(comment)] : []),
    el("div", { className: "row end" },
      [close, editButton(comment.id), ...review, resolveButton(comment.id), ...next]),
  ]);
  node.dataset.id = comment.id;
  return node;
}

/** Next to the box's pin, which sits on its top-left corner: above the box, else beside
 * its top (right, then left), else under it, else inside its top-left corner. The box
 * itself stays in view. Never under the Play hint or the Play bar, nor on a dialog
 * already in `taken`. Returns the spot taken. */
function placeBubble(node, comment, taken = []) {
  const { width, height } = sizeOf(node);
  const room = across();
  const gap = BUBBLE_GAP / playPage.scale;
  const pinTop = comment.y - PIN_ROOM / playPage.scale;
  // the floating Play bar covers part of the page, at the top unless dragged lower:
  // a dialog stays below it when it sits in the top half, else above it
  const bar = $("bar").getBoundingClientRect();
  const pageTop = $("page-inner").getBoundingClientRect().top;
  const barOnTop = bar.top + bar.height / 2 < innerHeight / 2;
  const ceiling = barOnTop ? Math.max(0, bar.bottom - pageTop + BUBBLE_GAP) / playPage.scale : 0;
  const lowest = $("page-inner").offsetHeight - HINT_ROOM / playPage.scale;
  const floor = barOnTop ? lowest : Math.min(lowest, (bar.top - pageTop - BUBBLE_GAP) / playPage.scale);
  const fitsAcross = (left) => left >= room.min && left + width <= room.max;
  const atBoxLeft = Math.max(room.min, Math.min(comment.x, room.max - width));
  const besideTop = Math.max(ceiling, Math.min(comment.y, floor - height));
  const right = comment.x + comment.w + gap;
  const leftOf = comment.x - gap - width;
  const below = comment.y + comment.h + gap;
  const spots = [
    { left: atBoxLeft, top: pinTop - gap - height, ok: pinTop - gap - height >= ceiling },
    { left: right, top: besideTop, ok: fitsAcross(right) },
    { left: leftOf, top: besideTop, ok: fitsAcross(leftOf) },
    { left: atBoxLeft, top: below, ok: below + height <= floor },
  ];
  const inside = { left: Math.max(room.min, Math.min(comment.x + gap, room.max - width)), top: besideTop + gap };
  const free = ({ left, top }) => !taken.some((other) => overlap(other,
    { left, top, right: left + width, bottom: top + height }));
  const { left, top } = spots.find((spot) => spot.ok && free(spot))
    ?? spots.find((spot) => spot.ok) ?? inside;
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  return { left, top, right: left + width, bottom: top + height };
}

/** Shown all at once while crowded: from the top down, each dialog that hits one already
 * settled moves just below it. A dialog the user dragged stays where it was put. */
function spreadOut(nodes, spots) {
  const order = spots.map((spot, index) => index).sort((a, b) => spots[a].top - spots[b].top);
  const settled = [];
  for (const index of order) {
    let spot = spots[index];
    if (!moved.has(nodes[index].dataset.id)) {
      let hit = settled.find((other) => overlap(spot, other));
      while (hit) {
        const top = hit.bottom + SPREAD_GAP;
        spot = { ...spot, top, bottom: top + (spot.bottom - spot.top) };
        hit = settled.find((other) => overlap(spot, other));
      }
      nodes[index].style.top = `${spot.top}px`;
    }
    settled.push(spot);
  }
}

const SPREAD_GAP = 8;
const FEW_COMMENTS = 3; // up to this many open by themselves on a page
let dialogsAllOpen = false; // what Play's Show/Hide all item acts on

const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;


function onBubbleClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.shot) return openShot(button.dataset.shot);
  if (button.dataset.edit) return startEdit(button.dataset.edit);
  if (button.dataset.next) return openNextRevised(button.dataset.next);
  if (button.dataset.notYet) return post("/api/comments/not-yet", { id: button.dataset.notYet });
  if (button.dataset.id) return resolveLater(button.dataset.id);
  set({ open: null });
}

export function bindComments() {
  $("shot-view").addEventListener("click", () => $("shot-view").close()); // a click anywhere closes it
  // the button only switches drawing; showing comments is the menu's job
  $("comment").addEventListener("click", () => {
    set({ commenting: !state.commenting, draft: null });
    // text selected before commenting turned on becomes the new comment
    if (state.commenting && state.viewing) $("viewer-frame").contentWindow.postMessage({ takeSelection: true }, "*");
  });
  $("toggle-all").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    set(dialogsAllOpen
      ? { hideDialogs: true, showAll: false, commenting: false, draft: null, open: null }
      : { hideDialogs: false, showAll: true, pins: true });
  });
  $("toggle-pins").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    set({ pins: !state.pins });
  });
  $("list-items").addEventListener("click", onListClick);
  $("review-filter").addEventListener("click", () => set({ reviewOnly: !state.reviewOnly }));
  $("list-button").addEventListener("click", () => setListOpen(!state.listOpen));
  $("draft").addEventListener("submit", saveDraft);
  $("draft-cancel").addEventListener("click", () => set({ draft: null }));
  $("toasts").addEventListener("click", onUndo);
  // the browser's own "leave site?" dialog, while a resolve still waits to be saved
  window.addEventListener("beforeunload", (event) => {
    if (waiting.size) event.preventDefault();
  });
  $("page-bubbles").addEventListener("click", onBubbleClick);
  $("page-bubbles").addEventListener("pointerdown", onBubbleDown);
  $("page-bubbles").addEventListener("pointermove", onBubbleMove);
  $("page-bubbles").addEventListener("pointerup", () => { bubbleDrag = null; });
}
