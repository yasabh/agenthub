// The API: one poll for everything, and the three saves.
import { POLL_MS, set } from "./state.js";

let paused = () => false;

/** Skip polls while `isBusy()` (a drag: a poll would snap the frame back). */
export function pausePollsWhile(isBusy) {
  paused = isBusy;
}

export async function load() {
  if (document.hidden || paused()) return;
  try {
    const response = await fetch("/api/board", { priority: "low", signal: AbortSignal.timeout(POLL_MS) });
    if (!response.ok) throw new Error(`board ${response.status}`);
    set({ ...(await response.json()), offline: false, loaded: true });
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
