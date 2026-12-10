// DOM helpers shared by the views.

const MIN_BOX = 12; // a drag shorter than this is a click: it marks a box around the spot
const CLICK_BOX = 40;

export const $ = (id) => document.getElementById(id);

/** Play lays a page out at the picked size and scales it to the window, so a comment box
 * stays on the same content whatever the window size. Coordinates inside #page-inner are
 * page pixels; `scale` turns screen pixels into them. */
export const playPage = { scale: 1 };

export function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function svgIcon(pathData) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

/** A comment's box on a page shown at `scale`, numbered on its corner; a draft is dashed. */
export function area(comment, scale) {
  const node = el("div", { className: comment.number ? "area" : "area new" });
  node.style.left = `${comment.x * scale}px`;
  node.style.top = `${comment.y * scale}px`;
  node.style.width = `${comment.w * scale}px`;
  node.style.height = `${comment.h * scale}px`;
  if (comment.number) node.append(el("span", { className: "pin", textContent: comment.number }));
  if (comment.id) node.dataset.id = comment.id;
  return node;
}

/** Where the pointer is on a page shown at `scale` inside `rect`, in the page's own pixels. */
export const pointOn = (event, rect, scale) => ({
  x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale,
});

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

/** The box dragged from `start` to the pointer, in page pixels; it stays on the page
 * even when the pointer runs past its edge. */
export function dragBox(start, event, rect, scale) {
  const width = rect.width / scale;
  const height = rect.height / scale;
  const point = pointOn(event, rect, scale);
  const end = { x: clamp(point.x, 0, width), y: clamp(point.y, 0, height) };
  let box = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    w: Math.abs(end.x - start.x), h: Math.abs(end.y - start.y) };
  if (box.w * scale < MIN_BOX && box.h * scale < MIN_BOX) {
    const size = Math.min(CLICK_BOX, width, height);
    box = { x: clamp(start.x - size / 2, 0, width - size), y: clamp(start.y - size / 2, 0, height - size),
      w: size, h: size };
  }
  return { x: Math.round(box.x), y: Math.round(box.y),
    w: Math.max(1, Math.round(box.w)), h: Math.max(1, Math.round(box.h)) };
}
