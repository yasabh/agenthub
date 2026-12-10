// The comments panel: the draft form, open comments, Resolve, hide and show.
import { post } from "./data.js";
import { ago, openComments, set, state, titleOf } from "./state.js";
import { $, PAGE_W, el, playPage } from "./ui.js";

/** In Play only the page on screen; on the canvas the whole project. */
export const visibleComments = () => openComments()
  .filter((c) => !state.viewing || c.file === state.viewing);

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
  $("panel").hidden = !state.panel || Boolean(state.viewing); // Play shows them as dialogs
  // Play names what its dialogs show (renderBubbles); the canvas names its panel
  if (!state.viewing) $("toggle-panel").textContent = state.panel ? "Hide all comments" : "Show all comments";
  $("toggle-pins").textContent = state.pins ? "Hide comment pins" : "Show comment pins";
  $("no-comments").hidden = comments.length > 0;
  $("comments").replaceChildren(...comments.map((c) => el("div", { className: "card" }, [
    el("div", { className: "row" }, [
      el("span", { className: "pin", textContent: c.number }),
      el("span", { className: "ellipsis", textContent: titleOf(c.file), title: c.file }),
      el("span", { className: "grow" }),
      el("span", { className: "muted small", textContent: ago(Date.parse(c.created) / 1000) }),
    ]),
    el("p", { className: "text", textContent: c.text }),
    el("div", { className: "row end" }, [resolveButton(c.id)]),
  ])));
  // the form shows once the pointer is released, not while the box is still being drawn
  $("draft").hidden = !state.draft || Boolean(state.draft.drawing);
  // the Play dialog sits beside its box, so the page name would only repeat what is on screen
  if (state.draft) {
    $("draft-target").textContent = state.viewing ? "New comment" : `New comment on ${titleOf(state.draft.file)}`;
  }
  placeDraft();
}

/** In Play the draft opens as a dialog under its box; on the canvas it sits in the panel.
 * Moved only when its place changes, so typing keeps its focus through re-renders. */
function placeDraft() {
  const draft = $("draft");
  const home = state.viewing ? $("page-inner") : $("panel");
  if (draft.parentElement !== home) home.prepend(draft);
  draft.classList.toggle("bubble", Boolean(state.viewing));
  if (state.viewing && state.draft && !draft.hidden) placeBubble(draft, state.draft);
}

async function saveDraft(event) {
  event.preventDefault();
  const { file, x, y, w, h } = state.draft;
  await post("api/comments", { file, x, y, w, h, text: $("draft-text").value });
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
  post("api/comments/resolve", { id }).finally(() => stopHiding(id));
}

function onUndo(event) {
  const id = event.target.closest("button")?.dataset.id;
  if (!id) return;
  stopWaiting(id);
  stopHiding(id);
}

function onResolve(event) {
  const id = event.target.closest("button")?.dataset.id;
  if (id) resolveLater(id);
}

const BUBBLE_GAP = 12;
const TALL_BOX = 120; // a box taller than this gets its dialog beside its top, not far below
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
    && (allFit || comments.length <= FEW_COMMENTS || state.commenting || state.panel);
  dialogsAllOpen = allOpen && comments.length > 0;
  $("toggle-panel").textContent = dialogsAllOpen ? "Hide all comments" : "Show all comments";
  if (allOpen && !allFit) spreadOut(nodes, spots);
  nodes.forEach((node, index) => {
    node.hidden = !allOpen && comments[index].id !== state.open;
    node.querySelector(".close").hidden = allOpen; // all open: nothing to close one by one
  });
}

// A dialog dragged aside stays there and a tapped one stays on top, for this visit only.
const BUBBLE_Z = 3;
const moved = new Map(); // comment id -> { left, top }
let raised = []; // comment ids, the last one on top
let bubbleDrag = null; // { node, startX, startY, left, top }
export const draggingBubble = () => bubbleDrag !== null;

/** The spot a dialog was dragged to, applied to it; null if it was never moved. */
function movedSpot(node) {
  const spot = moved.get(node.dataset.id);
  if (!spot) return null;
  node.style.left = `${spot.left}px`;
  node.style.top = `${spot.top}px`;
  return { ...spot, right: spot.left + node.offsetWidth, bottom: spot.top + node.offsetHeight };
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
  const spot = {
    left: Math.max(0, Math.min(left + (event.clientX - startX) / scale, PAGE_W - node.offsetWidth)),
    top: Math.max(0, Math.min(top + (event.clientY - startY) / scale,
      $("page-inner").offsetHeight - node.offsetHeight)),
  };
  moved.set(node.dataset.id, spot);
  movedSpot(node);
}

function bubbleFor(comment) {
  const close = el("button", { type: "button", className: "btn small close", textContent: "Close" });
  const node = el("div", { className: "card bubble" }, [
    el("div", { className: "row" }, [
      el("span", { className: "pin", textContent: comment.number }),
      el("span", { className: "grow" }),
      el("span", { className: "muted small", textContent: ago(Date.parse(comment.created) / 1000) }),
    ]),
    el("p", { className: "text", textContent: comment.text }),
    el("div", { className: "row end" }, [close, resolveButton(comment.id)]),
  ]);
  node.dataset.id = comment.id;
  return node;
}

/** Near the box's pin: under a short box, else above it; beside a tall one at its top,
 * else inside its top-left corner. Never under the Play hint. Returns the spot taken. */
function placeBubble(node, comment) {
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const floor = $("page-inner").offsetHeight - HINT_ROOM;
  const below = comment.y + comment.h + BUBBLE_GAP;
  const above = comment.y - BUBBLE_GAP - height;
  let left = Math.max(0, Math.min(comment.x, PAGE_W - width));
  let top;
  if (comment.h > TALL_BOX) {
    const right = comment.x + comment.w + BUBBLE_GAP;
    const leftOf = comment.x - BUBBLE_GAP - width;
    if (right + width <= PAGE_W) left = right;
    else if (leftOf >= 0) left = leftOf;
    else left = Math.min(comment.x + BUBBLE_GAP, PAGE_W - width);
    top = Math.max(0, Math.min(left === comment.x + BUBBLE_GAP ? comment.y + BUBBLE_GAP : comment.y,
      floor - height));
  } else if (below + height <= floor) {
    top = below;
  } else if (above >= 0) {
    top = above;
  } else {
    const right = comment.x + comment.w + BUBBLE_GAP;
    left = Math.max(0, right + width <= PAGE_W ? right : comment.x - BUBBLE_GAP - width);
    top = Math.max(0, Math.min(comment.y, floor - height));
  }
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
  if (button.dataset.id) return resolveLater(button.dataset.id);
  set({ open: null });
}

export function bindComments() {
  // one button: on opens the panel to write in, off closes it and gives the canvas its width back;
  // Play writes in a dialog on the page, so the panel stays as it is there
  $("comment").addEventListener("click", () => set({
    commenting: !state.commenting, draft: null,
    panel: state.viewing ? state.panel : !state.commenting,
    hideDialogs: state.viewing && state.commenting, // on shows the dialogs again
  }));
  $("toggle-panel").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    if (state.viewing) {
      return set(dialogsAllOpen
        ? { hideDialogs: true, panel: false, commenting: false, draft: null, open: null }
        : { hideDialogs: false, panel: true, pins: true });
    }
    set(state.panel ? { panel: false, commenting: false, draft: null } : { panel: true, pins: true });
  });
  $("toggle-pins").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    set({ pins: !state.pins });
  });
  $("draft").addEventListener("submit", saveDraft);
  $("draft-cancel").addEventListener("click", () => set({ draft: null }));
  $("comments").addEventListener("click", onResolve);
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
