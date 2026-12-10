// The comments panel: the draft form, open comments, Resolve, hide and show.
import { post } from "./data.js";
import { ago, openComments, set, state, titleOf } from "./state.js";
import { $, el } from "./ui.js";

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
  $("panel").hidden = !state.panel;
  $("toggle-panel").textContent = state.panel ? "Hide all comments" : "Show all comments";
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
  $("draft").hidden = !state.draft;
  if (state.draft) $("draft-target").textContent = `New comment on ${titleOf(state.draft.file)}`;
}

async function saveDraft(event) {
  event.preventDefault();
  const { file, x, y, w, h } = state.draft;
  await post("api/comments", { file, x, y, w, h, text: $("draft-text").value });
  $("draft-text").value = "";
  set({ draft: null });
}

function onResolve(event) {
  const id = event.target.closest("button")?.dataset.id;
  if (id) post("api/comments/resolve", { id });
}

export function bindComments() {
  // drawing a box needs the panel to write in
  $("comment").addEventListener("click", () => set({
    commenting: !state.commenting, draft: null, panel: state.panel || !state.commenting,
  }));
  $("toggle-panel").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    set(state.panel ? { panel: false, commenting: false, draft: null } : { panel: true });
  });
  $("toggle-pins").addEventListener("click", () => {
    $("comment-menu").hidePopover();
    set({ pins: !state.pins });
  });
  $("draft").addEventListener("submit", saveDraft);
  $("draft-cancel").addEventListener("click", () => set({ draft: null }));
  $("comments").addEventListener("click", onResolve);
}
