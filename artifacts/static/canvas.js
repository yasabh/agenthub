// The canvas: frames at the picked page size, arrows for links between files, drag, pan,
// zoom, Play. Comments are made and read in Play; a frame only counts them.
import { post } from "./data.js";
import {
  HEAD_H, PLAY_START, ago, fileUrl, frameSize, openComments, pageSize, set, shownFiles, state,
} from "./state.js";
import { $, el } from "./ui.js";


const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2;
const ZOOM_STEP = 1.25;
let gesture = null; // { kind: "pan" | "move", name?, startX, startY, origin }

export const dragging = () => gesture !== null;

// --- render ---
/** Right side to left side; a link back to the left runs left side to right side. */
function arrowPath(from, to, frame) {
  const back = to.x + frame.w <= from.x;
  const direction = back ? -1 : 1;
  const startX = back ? from.x : from.x + frame.w;
  const endX = back ? to.x + frame.w + 4 : to.x - 4;
  const startY = from.y + HEAD_H + frame.h / 2;
  const endY = to.y + HEAD_H + frame.h / 2;
  const bend = direction * Math.max(40, Math.abs(endX - startX) / 2);
  return `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`;
}

function makeFrame(file) {
  const iframe = el("iframe", { loading: "lazy", tabIndex: -1, title: file.name });
  iframe.setAttribute("sandbox", "allow-scripts");
  return el("div", { className: "frame" }, [
    el("div", { className: "frame-head" }, [el("span", { className: "ellipsis name" }),
      el("span", { className: "tag warn-tag", textContent: "Name not standard", hidden: true }),
      el("span", { className: "tag revised-tag updated-tag", textContent: "Updated", hidden: true })]),
    el("div", { className: "preview" }, [iframe, el("div", { className: "shield" }),
      el("span", { className: "count", hidden: true })]),
    el("span", { className: "muted small changed" }),
  ]);
}

function renderFrames(files, comments) {
  const box = $("frames");
  const existing = new Map([...box.children].map((node) => [node.dataset.name, node]));
  for (const file of files) {
    const node = existing.get(file.name) ?? box.appendChild(makeFrame(file));
    existing.delete(file.name);
    node.dataset.name = file.name;
    node.style.left = `${file.x}px`;
    node.style.top = `${file.y}px`;
    node.querySelector(".name").textContent = file.title;
    node.querySelector(".name").title = file.name;
    node.querySelector(".changed").textContent = ago(file.mtime);
    const warn = node.querySelector(".warn-tag");
    warn.hidden = file.standard;
    node.querySelector(".updated-tag").hidden = !state.updated.includes(file.name);
    warn.title = `${file.name}: should be <project>[.<app>]-<screen>[-<state>][-opt-<x>].html`;
    const iframe = node.querySelector("iframe");
    if (iframe.dataset.src !== fileUrl(file)) iframe.src = iframe.dataset.src = fileUrl(file);
    const count = comments.filter((c) => c.file === file.name).length;
    const badge = node.querySelector(".count");
    badge.hidden = count === 0;
    badge.textContent = count;
    badge.title = `${count} open comment${count === 1 ? "" : "s"} at this size, opens in Play`;
  }
  existing.forEach((node) => node.remove());
}

export function renderCanvas() {
  const files = shownFiles();
  const byName = new Map(files.map((f) => [f.name, f]));
  $("empty").hidden = state.files.length > 0;
  $("play").hidden = files.length === 0;
  $("no-match").hidden = state.files.length === 0 || files.length > 0;
  $("no-match").textContent = `No file name contains "${state.query}".`;
  $("zoom-out").disabled = state.zoom <= ZOOM_MIN;
  $("zoom-in").disabled = state.zoom >= ZOOM_MAX;
  const frame = frameSize();
  const page = pageSize();
  const sizes = { "--frame-w": frame.w, "--frame-h": frame.h, "--page-w": page.w, "--page-h": page.h };
  for (const [name, value] of Object.entries(sizes)) $("canvas").style.setProperty(name, `${value}px`);
  $("canvas").style.setProperty("--frame-scale", String(frame.scale));
  $("zoom").textContent = `${Math.round(state.zoom * 100)}%`;
  $("world").style.transform = `translate(${state.pan.x}px, ${state.pan.y}px) scale(${state.zoom})`;
  renderFrames(files, openComments());
  $("arrows").replaceChildren(...files.flatMap((from) => from.links
    .filter((name) => byName.has(name))
    .map((name) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", arrowPath(from, byName.get(name), frame));
      path.setAttribute("marker-end", "url(#head)");
      return path;
    })));
}

// --- handlers ---
/** Play from the top-left frame of the project, as a flow reads. */
function play() {
  const first = shownFiles().toSorted((a, b) => a.y - b.y || a.x - b.x)[0];
  if (first) set({ viewing: first.name, ...PLAY_START });
}

export function fitAll() {
  const files = shownFiles();
  if (files.length === 0) return;
  const left = Math.min(...files.map((f) => f.x));
  const top = Math.min(...files.map((f) => f.y));
  const frame = frameSize();
  const width = Math.max(...files.map((f) => f.x + frame.w)) - left;
  const height = Math.max(...files.map((f) => f.y + HEAD_H + frame.h + 20)) - top;
  const box = $("canvas").getBoundingClientRect();
  const fit = Math.min((box.width - 80) / width, (box.height - 80) / height);
  const zoom = Math.min(1, Math.max(ZOOM_MIN, fit));
  set({ zoom, pan: { x: 40 - left * zoom, y: 40 - top * zoom } });
}

function zoomAround(zoom, pointX, pointY) {
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
  set({ zoom: next, pan: {
    x: pointX - (pointX - state.pan.x) * (next / state.zoom),
    y: pointY - (pointY - state.pan.y) * (next / state.zoom),
  } });
}

function zoomStep(factor) {
  const box = $("canvas").getBoundingClientRect();
  zoomAround(state.zoom * factor, box.width / 2, box.height / 2);
}

function onDown(event) {
  const frame = event.target.closest(".frame");
  if (event.target.closest("button, a")) return;
  if (frame && !event.target.closest(".frame-head")) return; // previews take clicks, not drags
  const name = frame?.dataset.name;
  const origin = name ? shownFiles().find((f) => f.name === name) : state.pan;
  gesture = { kind: name ? "move" : "pan", name, startX: event.clientX, startY: event.clientY, origin };
  $("canvas").setPointerCapture(event.pointerId);
  $("canvas").classList.add("grabbing");
}

function onMove(event) {
  if (!gesture) return;
  const scale = gesture.kind === "move" ? state.zoom : 1;
  const x = Math.round(gesture.origin.x + (event.clientX - gesture.startX) / scale);
  const y = Math.round(gesture.origin.y + (event.clientY - gesture.startY) / scale);
  if (gesture.kind === "pan") return set({ pan: { x, y } });
  set({ layout: { ...state.layout, [gesture.name]: { x, y } } });
}

function onUp() {
  const done = gesture;
  gesture = null;
  $("canvas").classList.remove("grabbing");
  if (done?.kind !== "move" || !state.layout[done.name]) return;
  post("/api/layout", { name: done.name, ...state.layout[done.name] });
}

/** A frame opens in Play. */
function onClick(event) {
  if (!event.target.classList.contains("shield")) return;
  set({ viewing: event.target.closest(".frame").dataset.name, ...PLAY_START });
}

function onWheel(event) {
  if (!event.ctrlKey) return;
  event.preventDefault();
  const box = $("canvas").getBoundingClientRect();
  zoomAround(state.zoom * (event.deltaY < 0 ? 1.1 : 0.9), event.clientX - box.left, event.clientY - box.top);
}

export function bindCanvas() {
  const canvas = $("canvas");
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("click", onClick);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  $("fit").addEventListener("click", fitAll);
  $("zoom-in").addEventListener("click", () => zoomStep(ZOOM_STEP));
  $("zoom-out").addEventListener("click", () => zoomStep(1 / ZOOM_STEP));
  $("play").addEventListener("click", play);
  $("filter").addEventListener("input", (event) => set({ query: event.target.value }));
}
