// The API: one poll for everything, and the three saves.
import { POLL_MS, currentProject, projectOf, set, state } from "./state.js";

let paused = () => false;
const HIDDEN_EVERY = 5; // a hidden tab polls every 5th time: the server still knows it is open
let skipped = 0;
let code = null; // the canvas code this tab runs; a newer one on the server reloads it

/** Skip polls while `isBusy()` (a drag: a poll would snap the frame back). */
export function pausePollsWhile(isBusy) {
  paused = isBusy;
}

export async function load() {
  if (paused()) return;
  if (document.hidden && ++skipped % HIDDEN_EVERY) return;
  const project = state.viewing ? projectOf(state.viewing) : currentProject();
  try {
    const response = await fetch(`/api/board?project=${encodeURIComponent(project ?? "")}`, { priority: "low", signal: AbortSignal.timeout(POLL_MS) });
    if (!response.ok) throw new Error(`board ${response.status}`);
    const board = await response.json();
    code ??= board.code;
    // new canvas code: reload, but never over a comment being written or an Undo still open
    if (board.code !== code && !state.draft && !state.resolving.length) return location.reload();
    set({ ...board, offline: false, loaded: true });
  } catch {
    set({ offline: true });
  }
}

export async function post(path, body) {
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error ?? `HTTP ${response.status}`);
  set({ error: "" });
  await load();
}
