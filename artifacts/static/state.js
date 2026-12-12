// State, the one way to change it (set), and the rules that need no DOM.

// --- constants ---
export const POLL_MS = 2000;
/** The sizes a page is drawn at, from common screens; comments belong to one size.
 * `preview` is the canvas frame's scale: every size stands about 180px tall, so one saved
 * layout fits them all. Keep the names in step with SIZES in server.py. */
export const SIZES = {
  desktop: { w: 1440, h: 900, preview: 0.2 },
  tablet: { w: 1024, h: 768, preview: 0.235 }, // held sideways
  phone: { w: 390, h: 844, preview: 0.21 },
};
export const HEAD_H = 28; // frame name bar + gap, above the preview
const GRID_X = 380;
const GRID_Y = 290;
const COLUMNS = 3;
const PROJECT_KEY = "artifacts-project"; // the project last shown
const SIZE_KEY = "artifacts-size"; // the page size last picked
const LIST_KEY = "artifacts-list"; // the canvas comment panel stays open across reloads
// The address is a link: /canvas/<project> is its canvas, /canvas/<project>/<screen> a page
// in Play (file <project>-<screen>.html). Older ?project= links still open their project.
const [LINK_PROJECT, LINK_SCREEN] = location.pathname.split("/").slice(2).map(decodeURIComponent);

// --- state ---
/** Opening a page in Play: only the pins show, not drawing; a tap opens one dialog. */
export const PLAY_START = { pins: true, hideDialogs: true, showAll: false, open: null, commenting: false };
export const state = {
  files: [], layout: {}, comments: [], query: "", commenting: false, draft: null,
  viewing: null, open: null, hideDialogs: false, resolving: [], offline: false, error: "",
  pan: { x: 0, y: 0 }, zoom: 1, showAll: false, pins: true,
  reviewOnly: false, // the canvas list shows only the comments Claude marked revised
  size: SIZES[saved(SIZE_KEY)] ? saved(SIZE_KEY) : "desktop",
  // ?project= in the link wins, so a link opens that project directly.
  project: LINK_PROJECT || new URLSearchParams(location.search).get("project")
    || saved(PROJECT_KEY) || "",
  listOpen: saved(LIST_KEY) === "open",
  loaded: false, // the first board came; until then a page in Play is not "deleted"
  notices: {}, // project -> { id, at }: Claude changed its mockups
  updated: [], // files Claude changed since this tab saw them; opening one in Play clears it
};
// A link to a page reopens it in Play, so a reload stays on it.
if (LINK_PROJECT && LINK_SCREEN) {
  const name = LINK_SCREEN === LINK_PROJECT ? LINK_PROJECT : `${LINK_PROJECT}-${LINK_SCREEN}`;
  Object.assign(state, { viewing: `${name}.html`, ...PLAY_START });
}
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

export function setListOpen(listOpen) {
  save(LIST_KEY, listOpen ? "open" : "closed");
  set({ listOpen });
}

export function setSize(size) {
  save(SIZE_KEY, size);
  set({ size, open: null, draft: null });
}

// --- rules ---
export const pageSize = () => SIZES[state.size];

/** A canvas frame at the current size: the page's own pixels times `scale`. */
export function frameSize() {
  const { w, h, preview } = pageSize();
  return { scale: preview, w: Math.round(w * preview), h: Math.round(h * preview) };
}

export const fileUrl = (file) => `/files/${encodeURIComponent(file.name)}?v=${file.mtime}`;
export const fileOf = (name) => state.files.find((f) => f.name === name);
export const titleOf = (name) => fileOf(name)?.title ?? name;

export function ago(seconds) {
  const date = new Date(seconds * 1000);
  const minutes = Math.floor((Date.now() - date) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m ago`;
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${time}`;
}

/** Files are named <project>[.<app>]-<screen>.html; one project (with its app) is shown at a time. */
export const projectOf = (name) => name.replace(/\.html$/, "").split("-")[0];
/** "abdyas.hai" reads "abdyas: hai" in the menu. */
export const projectLabel = (project) => project.replace(".", ": ");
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

/** Open comments of the current project at `size` (all sizes when null), numbered 1, 2, 3
 * across every size in the order they were made, so a number names one comment. One waiting
 * for its Undo keeps its number meanwhile, so the others do not jump. Comments from before
 * sizes existed were made on a desktop. */
export function openComments(size = state.size) {
  return state.comments
    .filter((c) => inProject(c.file) && !c.resolved && fileOf(c.file))
    .map((c, index) => ({ ...c, size: c.size ?? "desktop", number: index + 1 }))
    .filter((c) => (!size || c.size === size) && !state.resolving.includes(c.id));
}
