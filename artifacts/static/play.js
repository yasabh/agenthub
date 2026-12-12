// Loaded into every artifact the viewer shows. Names the page now in the frame and how far
// it is scrolled; draws the comment boxes the viewer sends right on the page, so they move
// with it exactly; scrolls when the viewer asks (while drawing a comment, the viewer's
// layer catches the wheel). A pin click goes back to the viewer. While drawing, it tells the
// viewer whether the pointer is over plain text: there the layer lets it through, so the text
// can be selected; it says so again when the pointer leaves the text. For a drawn box it
// names the element the box sits on (selector and HTML), for Claude to find it in the file.
const artifact = decodeURIComponent(location.pathname.split("/").pop());
const report = (extra = {}) => parent.postMessage({ artifact, scrollX, scrollY, ...extra }, "*");
addEventListener("scroll", () => report());

// in a shadow root: the page's own styles cannot reach the boxes, nor theirs the page
const host = document.createElement("div");
host.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;"
  + "pointer-events:none";
const root = host.attachShadow({ mode: "closed" });
const STYLE = `
.area { position: absolute; box-sizing: border-box; border: 2px solid var(--accent);
  border-radius: 6px; }
.area.open, .area.new { background: var(--wash); }
.area.open { box-shadow: 0 0 0 3px var(--wash); }
.area.new { border-style: dashed; }
.pin { position: absolute; left: -10px; top: -22px; width: 20px; height: 20px;
  border-radius: 10px 10px 10px 2px; background: var(--accent); color: var(--accent-text);
  font: 600 11px/20px system-ui, sans-serif; text-align: center; cursor: pointer;
  pointer-events: auto; transform: scale(var(--unscale)); transform-origin: bottom left; }`;

let pins = []; // [pin node, comment id] drawn now

function draw({ boxes, colors, unscale }) {
  host.style.setProperty("--accent", colors.accent);
  host.style.setProperty("--wash", colors.wash);
  host.style.setProperty("--accent-text", colors.accentText);
  host.style.setProperty("--unscale", String(unscale));
  const nodes = boxes.map((box) => {
    const node = document.createElement("div");
    node.className = `area${box.number ? "" : " new"}${box.open ? " open" : ""}`;
    node.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px`;
    if (box.number) {
      const pin = document.createElement("span");
      pin.className = "pin";
      pin.textContent = box.number;
      pin.addEventListener("click", () => report({ pin: box.id }));
      node.append(pin);
      pins.push(pin);
    }
    return node;
  });
  pins = pins.filter((pin) => nodes.some((node) => node.contains(pin)));
  const style = document.createElement("style");
  style.textContent = STYLE;
  root.replaceChildren(style, ...nodes);
  if (!host.isConnected) document.documentElement.append(host);
}

let onTextNow = false; // the viewer let the pointer through to text
// a field's own text: the browser selects inside it by itself
const FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea";
// while text is offered, all text selects (links and buttons too) and a click does nothing
const SELECTABLE = document.createElement("style");
SELECTABLE.textContent = "* { -webkit-user-drag: none; user-select: text !important; cursor: text !important; }";
function offerText(on) {
  onTextNow = on;
  if (on) document.head.append(SELECTABLE);
  else SELECTABLE.remove();
}
addEventListener("click", (event) => {
  if (onTextNow || SELECTABLE.isConnected) { event.preventDefault(); event.stopPropagation(); }
}, true);
const PAD = 2; // px around a character that still counts as on it

/** Whether (x, y) in the frame is on a visible character of plain page text. */
function onText(x, y) {
  const under = document.elementFromPoint(x, y);
  if (under?.matches(FIELD)) return Boolean(under.value || under.placeholder);
  const range = document.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer;
  if (!node || node.nodeType !== Node.TEXT_NODE) return false;
  if (!under?.contains(node)) return false; // covered by something else
  const char = document.createRange();
  for (const at of [range.startOffset, range.startOffset - 1]) {
    if (at < 0 || at >= node.length || !/\S/.test(node.data[at])) continue;
    char.setStart(node, at);
    char.setEnd(node, at + 1);
    const box = char.getBoundingClientRect();
    if (x >= box.left - PAD && x <= box.right + PAD && y >= box.top - PAD && y <= box.bottom + PAD) return true;
  }
  return false;
}

/** Whether (x, y) in the frame is on a comment's pin. */
const onPin = (x, y) => pins.some((pin) => {
  const r = pin.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
});
// while commenting, the viewer's layer lets the pointer through to a pin, so it can be clicked
let onPinNow = false;
function leavePin() {
  onPinNow = false;
  report({ overPin: false });
}

addEventListener("mousemove", (event) => {
  if (onPinNow && !onPin(event.clientX, event.clientY)) leavePin();
  if (!onTextNow || event.buttons || onText(event.clientX, event.clientY)) return;
  offerText(false); // left the text, and no selection is being dragged: drawing again
  report({ overText: false });
});
/** What was just selected (text, or inside a field): its box in frame pixels and its text. */
function selected() {
  const field = document.activeElement;
  if (field?.matches?.(FIELD) && field.selectionStart !== field.selectionEnd) {
    return { box: field.getBoundingClientRect(),
      quote: field.value.slice(field.selectionStart, field.selectionEnd) };
  }
  const selection = getSelection();
  const quote = selection.toString().trim();
  if (selection.isCollapsed || !quote) return null;
  return { box: selection.getRangeAt(0).getBoundingClientRect(), quote };
}

const MAX_HTML = 4000; // server.py MAX_HTML_CHARS
const MAX_QUOTE = 2000; // server.py MAX_COMMENT_CHARS
const SLACK = 4; // px a box may stick out of the element it is on

/** A CSS path to the element: up to the nearest id, with :nth-of-type where it is needed. */
function selectorOf(element) {
  const parts = [];
  for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
    if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
    let part = node.localName + [...node.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`).join("");
    const same = [...(node.parentElement?.children ?? [])].filter((n) => n.localName === node.localName);
    if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
    parts.unshift(part);
  }
  return parts.join(" > ").slice(0, 300);
}

/** The smallest element that holds the whole box (frame pixels). */
function elementUnder(box) {
  const at = document.elementsFromPoint(box.x + box.w / 2, box.y + box.h / 2).find((n) => n !== host);
  let node = at ?? document.body;
  while (node.parentElement && node !== document.body) {
    const r = node.getBoundingClientRect();
    if (r.left - SLACK <= box.x && r.top - SLACK <= box.y && r.right + SLACK >= box.x + box.w
      && r.bottom + SLACK >= box.y + box.h) break;
    node = node.parentElement;
  }
  return { selector: selectorOf(node) || "body", html: node.outerHTML.slice(0, MAX_HTML) };
}

addEventListener("mouseup", (event) => {
  if (!onTextNow) return;
  const what = selected();
  if (what) { // a selection made while commenting starts a comment on it
    const { box, quote } = what;
    offerText(false);
    report({ overText: false,
      selected: { x: box.left, y: box.top, w: box.width, h: box.height, quote: quote.slice(0, MAX_QUOTE) } });
    return;
  }
  if (!onText(event.clientX, event.clientY)) { offerText(false); report({ overText: false }); }
});
document.documentElement.addEventListener("mouseleave", () => {
  if (onPinNow) leavePin();
  if (onTextNow) { offerText(false); report({ overText: false }); }
});

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const { scrollBy: by, boxes, hit, describe, takeSelection } = event.data ?? {};
  if (describe) report({ element: elementUnder(describe) });
  if (takeSelection) { // commenting just turned on: text selected before it gets the comment
    const what = selected();
    if (what) report({ selected: { x: what.box.left, y: what.box.top, w: what.box.width,
      h: what.box.height, quote: what.quote.slice(0, MAX_QUOTE) } });
  }
  if (hit && onPin(Number(hit.x), Number(hit.y))) {
    onPinNow = true;
    report({ overPin: true });
    return;
  }
  if (by) scrollBy(Number(by.x) || 0, Number(by.y) || 0);
  if (Array.isArray(boxes)) draw(event.data);
  if (hit && onText(Number(hit.x), Number(hit.y))) { offerText(true); report({ overText: true }); }
});
report({ loaded: true });
