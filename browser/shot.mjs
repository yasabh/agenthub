// Shot service on 8932, for the artifacts container only (not published on the host):
//   GET /shot?file=<name>.html&size=desktop|tablet|phone&x=&y=&w=&h=  ->  image/png
// Draws the artifact at that page size in its own headless Chromium (not the shared profile,
// nothing on the noVNC screen), outlines the comment box and returns the box with a margin
// around it. It only ever opens http://artifacts:8090/files/<name>.html, so no other URL.
import http from "node:http";
import { chromium } from "playwright";

const PORT = 8932;
const ARTIFACTS = "http://artifacts:8090/files/";
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.html$/;
const SIZES = { desktop: [1440, 900], tablet: [1024, 768], phone: [390, 844] }; // artifacts/static/state.js
const MAX_COORD = 100_000;
const MARGIN = 48; // px of page around the box, so the shot shows where it sits
const TIMEOUT_MS = 15_000;

let browser = null; // launched on the first shot, kept for the next ones
const launch = async () => {
  if (!browser?.isConnected()) browser = await chromium.launch({ args: ["--no-sandbox"] });
  return browser;
};

function parse(url) {
  const q = url.searchParams;
  const file = q.get("file") ?? "";
  if (!NAME_RE.test(file)) throw new Error("bad file name");
  const size = SIZES[q.get("size")];
  if (!size) throw new Error("bad size");
  const box = {};
  for (const key of ["x", "y", "w", "h"]) {
    const value = Number(q.get(key));
    if (!Number.isInteger(value) || Math.abs(value) > MAX_COORD) throw new Error(`bad ${key}`);
    box[key] = value;
  }
  if (box.w < 1 || box.h < 1) throw new Error("empty box");
  return { file, size, box };
}

async function shoot({ file, size: [width, height], box }) {
  const context = await (await launch()).newContext({ viewport: { width, height } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(TIMEOUT_MS);
    await page.goto(ARTIFACTS + encodeURIComponent(file), { waitUntil: "load" });
    await page.evaluate((b) => {
      const mark = document.createElement("div");
      mark.style.cssText = `position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;`
        + `height:${b.h}px;box-sizing:border-box;border:2px solid #3d7be0;border-radius:6px;`
        + "z-index:2147483647;pointer-events:none";
      document.documentElement.append(mark);
    }, box);
    const full = await page.evaluate(() => [document.documentElement.scrollWidth,
      document.documentElement.scrollHeight]);
    const x = Math.max(0, box.x - MARGIN);
    const y = Math.max(0, box.y - MARGIN);
    const clip = { x, y, width: Math.min(full[0], box.x + box.w + MARGIN) - x,
      height: Math.min(full[1], box.y + box.h + MARGIN) - y };
    if (clip.width < 1 || clip.height < 1) throw new Error("box is outside the page");
    return await page.screenshot({ clip, fullPage: true });
  } finally {
    await context.close();
  }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://shot");
  if (req.method !== "GET" || url.pathname !== "/shot") {
    res.writeHead(404).end("not found");
    return;
  }
  let job;
  try {
    job = parse(url);
  } catch (error) {
    res.writeHead(400, { "Content-Type": "text/plain" }).end(error.message);
    return;
  }
  try {
    const png = await shoot(job);
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": png.length }).end(png);
  } catch (error) {
    console.log(`shot failed file=${job.file} error=${error.message}`);
    res.writeHead(502, { "Content-Type": "text/plain" }).end("shot failed");
  }
}).listen(PORT, "0.0.0.0", () => console.log(`shot ready port=${PORT}`));
