// State, the one way to change it (set), and the rules that need no DOM.

// --- constants ---
export const POLL_MS = 2000;
export const FRAME_W = 300;
export const PREVIEW_H = 190;
export const PREVIEW_SCALE = 0.25; // a frame shows a 1200x760 page at a quarter
export const HEAD_H = 28; // frame name bar + gap, above the preview
const GRID_X = 380;
const GRID_Y = 290;
const COLUMNS = 3;
const PROJECT_KEY = "artifacts-project"; // the project last shown

// --- state ---
export const state = {
  files: [], layout: {}, comments: [], query: "", commenting: false, draft: null,
  viewing: null, open: null, hideDialogs: false, resolving: [], offline: false, error: "", pan: { x: 0, y: 0 }, zoom: 1, panel: false, pins: true,
  // ?project= in the link wins, so a link opens that project directly.
  project: new URLSearchParams(location.search).get("project") ?? saved(PROJECT_KEY) ?? "",
};
const listeners = [];
let queued = false;

/** Run fn after every batch of changes. */
export function subscribe(fn) {
  listeners.push(fn);
}

/** Change state; listeners run once per batch, so no handler can forget to render. */
export function set(patch) {
  Object.assign(state, patch);
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    listeners.forEach((fn) => fn());
  });
}

function saved(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* this tab only */ }
}

export function setProject(project) {
  save(PROJECT_KEY, project);
  set({ project, query: "", draft: null });
}

// --- rules ---
export const fileUrl = (file) => `files/${encodeURIComponent(file.name)}?v=${file.mtime}`;
export const fileOf = (name) => state.files.find((f) => f.name === name);
export const titleOf = (name) => fileOf(name)?.title ?? name;

export function ago(seconds) {
  const date = new Date(seconds * 1000);
  const minutes = Math.floor((Date.now() - date) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return `Today ${time}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

/** Files are named <project>-<screen>.html; one project is shown at a time. */
const projectOf = (name) => name.replace(/\.html$/, "").split("-")[0];
export const projects = () => [...new Set(state.files.map((f) => projectOf(f.name)))].sort();
export const currentProject = () => (projects().includes(state.project) ? state.project : projects()[0]);
const inProject = (name) => projectOf(name) === currentProject();

/** Saved spot of a frame, else its cell in a 3-column grid.
 * shortcut: a grid cell can sit under a frame moved there, revisit if it bothers. */
function placeOf(file, index) {
  return state.layout[file.name] ?? {
    x: 40 + (index % COLUMNS) * GRID_X, y: 40 + Math.floor(index / COLUMNS) * GRID_Y,
  };
}

/** The current project's files that match the filter, each with its spot. */
export function shownFiles() {
  const query = state.query.toLowerCase();
  return state.files
    .filter((file) => inProject(file.name))
    .map((file, index) => ({ ...file, ...placeOf(file, index) }))
    .filter((file) => file.name.toLowerCase().includes(query));
}

/** Open comments of the current project, numbered in the order they were made. */
export function openComments() {
  return state.comments
    .filter((c) => inProject(c.file))
    .map((c, index) => ({ ...c, number: index + 1 }))
    .filter((c) => !c.resolved && !state.resolving.includes(c.id) && fileOf(c.file));
}
