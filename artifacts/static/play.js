// Loaded into every artifact the viewer shows. Names the page now in the frame and how far
// it is scrolled; draws the comment boxes the viewer sends right on the page, so they move
// with it exactly; scrolls when the viewer asks (while drawing a comment, the viewer's
// layer catches the wheel). A pin click goes back to the viewer.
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
    }
    return node;
  });
  const style = document.createElement("style");
  style.textContent = STYLE;
  root.replaceChildren(style, ...nodes);
  if (!host.isConnected) document.documentElement.append(host);
}

addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const { scrollBy: by, boxes } = event.data ?? {};
  if (by) scrollBy(Number(by.x) || 0, Number(by.y) || 0);
  if (Array.isArray(boxes)) draw(event.data);
});
report({ loaded: true });
