#!/usr/bin/env python3
"""Artifact canvas: shows the HTML files in one folder as frames, with layout and comments.

    GET  /                        the canvas page (static/)
    GET  /files/<name>.html       one artifact, sandboxed: its scripts get a blank origin;
                                  with play.js, so the viewer follows its links
    GET  /shots/<id>.png          the picture of a drawn box's comment
    GET  /api/board               files (newest first, with title and links), layout, comments,
                                  notices; ?project= marks that project's canvas as open
    GET  /api/open?project=       {"open": bool}: a tab shows that project's canvas now
    POST /api/layout              {"name", "x", "y"}: where a frame sits
    POST /api/comments            {"file", "size", "x", "y", "w", "h", "text"}: a comment on a box
                                  of the page drawn at that size (desktop, tablet or phone);
                                  with "quote" (the text it was made on by selecting it) or
                                  "element" ({"selector", "html"}: what the drawn box sits on)
    POST /api/comments/resolve    {"id"}
    POST /api/comments/not-yet    {"id"}: takes back the "revised" mark Claude set
    POST /api/comments/edit       {"id", "text"}: new text, a new request: the mark goes too

The artifact folder is read-only here; layout and comments live in the state folder,
where Claude reads the open comments and marks the ones it revised
("revised": {"note", "at"}). A drawn box (no quote) also gets a picture: the browser
helper's shot service draws the page and the server saves the PNG as shots/<id>.png in the
state folder ("shot" on the comment). Browser helper off: the comment just has no shot.
Exits after IDLE_MINUTES without a request.
"""
from __future__ import annotations

import html
import http.server
import json
import logging
import os
import pathlib
import re
import sys
import threading
import time
import urllib.parse
import urllib.request
import uuid
from collections.abc import Callable
from typing import Final

log = logging.getLogger("artifacts")

# The artifact files Claude writes (mounted read-only).
ARTIFACTS_DIR: Final = pathlib.Path(os.environ["ARTIFACTS_DIR"])
# layout.json and comments.json.
STATE_DIR: Final = pathlib.Path(os.environ["STATE_DIR"])
STATIC_DIR: Final = pathlib.Path(__file__).resolve().parent / "static"
PORT: Final = 8090
# An open canvas polls every 2 s, so this only passes once no tab is open.
IDLE_MINUTES: Final = int(os.environ.get("IDLE_MINUTES", "30"))
# Flat folder of plain names: nothing a path could escape with.
NAME_RE: Final = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.html")
# href="other.html" between artifacts draws an arrow.
LINK_RE: Final = re.compile(r"""href\s*=\s*["']\.?/?([A-Za-z0-9][A-Za-z0-9._-]{0,127}\.html)["'#?]""")
# The mockup naming rule (skillbook code-standard design.md):
# <project>[.<app>]-<screen>[-<state>][-opt-<x>].html, lowercase words joined by "-";
# the canvas groups by <project>[.<app>] and shows it as "project: app".
STANDARD_NAME_RE: Final = re.compile(r"[a-z0-9]+(?:\.[a-z0-9]+)?(?:-[a-z0-9]+)+\.html")
# a lone letter at the end is a design option written without "opt-", like home-a
BARE_OPTION_RE: Final = re.compile(r"(?<!-opt)-[a-z]\.html$")
TITLE_RE: Final = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
MAX_TITLE_CHARS: Final = 120
# Tells the viewer which artifact its frame shows after a click on a link inside it.
PLAY_TAG: Final = b'\n<script src="/play.js"></script>\n'
MAX_FILES: Final = 500
MAX_COMMENTS: Final = 2000
MAX_COMMENT_CHARS: Final = 2000
MAX_BODY_BYTES: Final = 64 * 1024
MAX_COORD: Final = 100_000
SIZES: Final = ("desktop", "tablet", "phone")  # the page sizes Play draws; static/state.js
MAX_SELECTOR_CHARS: Final = 300
MAX_HTML_CHARS: Final = 4000  # static/play.js cuts the element's HTML to this
# The browser helper's shot service (browser/shot.mjs); empty turns shots off.
SHOT_URL: Final = os.environ.get("SHOT_URL", "http://browser:8932/shot")
SHOT_TIMEOUT_S: Final = 30
MAX_SHOT_BYTES: Final = 8 * 1024 * 1024
SHOT_PATH_RE: Final = re.compile(r"/shots/([0-9a-f]{32})\.png")
STATIC_FILES: Final = {
    "/canvas": ("index.html", "text/html; charset=utf-8"),
    "/app.css": ("app.css", "text/css; charset=utf-8"),
    **{f"/{name}": (name, "text/javascript; charset=utf-8") for name in (
        "app.js", "theme.js", "state.js", "ui.js", "data.js", "canvas.js", "comments.js", "viewer.js",
        "play.js")},
}
PAGE_CSP: Final = ("default-src 'self'; frame-src 'self'; object-src 'none'; "
                   "base-uri 'none'; frame-ancestors 'none'")
# Blank origin: an artifact cannot read the canvas, the API or another artifact.
ARTIFACT_CSP: Final = "sandbox allow-scripts allow-popups allow-forms; frame-ancestors 'self'"

# A canvas tab polls every 2 s, a hidden one every 10 s: unheard this long, it is closed.
OPEN_SECONDS: Final = 15
PROJECT_RE: Final = re.compile(r"[a-z0-9]+(?:\.[a-z0-9]+)?")

state_lock = threading.Lock()
# project -> when a canvas tab of it last polled (time.time())
seen: dict[str, float] = {}
# name -> (mtime, title, links): one entry per file, re-read only when the file changes.
read_cache: dict[str, tuple[float, str, list[str]]] = {}


def artifact_path(name: str) -> pathlib.Path:
    """The file for a name from a request; ValueError unless it is a plain file in the folder."""
    if not NAME_RE.fullmatch(name):
        raise ValueError("bad file name")
    path = ARTIFACTS_DIR / name
    if path.is_symlink() or not path.is_file():
        raise FileNotFoundError(name)
    return path


def title_and_links(path: pathlib.Path, mtime: float) -> tuple[str, list[str]]:
    """The page's <title> (else the name without .html) and the artifacts it links to."""
    cached = read_cache.get(path.name)
    if cached is None or cached[0] != mtime:
        text = path.read_text(encoding="utf-8", errors="replace")
        found = TITLE_RE.search(text)
        title = " ".join(html.unescape(found.group(1)).split()) if found else ""
        title = title[:MAX_TITLE_CHARS] or path.name.removesuffix(".html")
        cached = (mtime, title, sorted(set(LINK_RE.findall(text)) - {path.name}))
        read_cache[path.name] = cached
    return cached[1], cached[2]


def standard_name(name: str) -> bool:
    return bool(STANDARD_NAME_RE.fullmatch(name)) and not BARE_OPTION_RE.search(name)


def list_files() -> list[dict]:
    paths = [p for p in ARTIFACTS_DIR.glob("*.html")
             if NAME_RE.fullmatch(p.name) and p.is_file() and not p.is_symlink()]
    stats = sorted(((p, p.stat()) for p in paths), key=lambda ps: ps[1].st_mtime, reverse=True)
    stats = stats[:MAX_FILES]
    names = {p.name for p, _ in stats}
    files = []
    for path, stat in stats:
        title, links = title_and_links(path, stat.st_mtime)
        files.append({"name": path.name, "title": title, "standard": standard_name(path.name),
                      "mtime": stat.st_mtime,
                      "size": stat.st_size, "links": [n for n in links if n in names]})
    return files


def read_state(name: str, empty: dict | list) -> dict | list:
    try:
        return json.loads((STATE_DIR / name).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return empty


def write_state(name: str, value: dict | list) -> None:
    tmp = STATE_DIR / f".{name}.tmp"
    tmp.write_text(json.dumps(value, indent=1), encoding="utf-8")
    tmp.replace(STATE_DIR / name)


def coord(body: dict, key: str, low: int = -MAX_COORD) -> int:
    value = body.get(key)
    if type(value) is not int or not low <= value <= MAX_COORD:
        raise ValueError(f"{key} must be a whole number from {low} to {MAX_COORD}")
    return value


def code_version() -> float:
    """Newest change to the canvas code: open tabs reload when it moves."""
    paths = [pathlib.Path(__file__), *STATIC_DIR.iterdir()]
    return max(p.stat().st_mtime for p in paths if p.is_file())


def board(project: str = "") -> dict:
    if PROJECT_RE.fullmatch(project):
        seen[project] = time.time()
    with state_lock:
        return {"files": list_files(), "layout": read_state("layout.json", {}),
                "comments": read_state("comments.json", []),
                # project -> {"id", "at"}: Claude changed its mockups (canvas_mcp.py writes it)
                "notices": read_state("notices.json", {}), "code": code_version()}


def canvas_open(project: str) -> bool:
    return time.time() - seen.get(project, 0) < OPEN_SECONDS


def save_layout(body: dict) -> None:
    name = body.get("name")
    if not isinstance(name, str) or not NAME_RE.fullmatch(name):
        raise ValueError("bad file name")
    with state_lock:
        layout = read_state("layout.json", {})
        if name not in layout and len(layout) >= MAX_FILES:
            raise ValueError("layout is full")
        layout[name] = {"x": coord(body, "x"), "y": coord(body, "y")}
        write_state("layout.json", layout)


def comment_text(body: dict) -> str:
    text = body.get("text")
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_COMMENT_CHARS:
        raise ValueError(f"comment must be 1 to {MAX_COMMENT_CHARS} characters")
    return text.strip()


def optional_text(value: object, key: str, limit: int) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"{key} must be 1 to {limit} characters")
    return value.strip()


def comment_context(body: dict) -> dict:
    """What the box is on: the selected text, or the element under a drawn box."""
    quote = optional_text(body.get("quote"), "quote", MAX_COMMENT_CHARS)
    if quote is not None:
        return {"quote": quote}
    element = body.get("element")
    if element is None:
        return {}
    if not isinstance(element, dict):
        raise ValueError("element must be an object")
    return {"element": {
        "selector": optional_text(element.get("selector"), "element selector", MAX_SELECTOR_CHARS),
        "html": optional_text(element.get("html"), "element html", MAX_HTML_CHARS)}}


def take_shot(comment: dict) -> None:
    """Asks the shot service for the box's picture; on any failure the comment keeps none."""
    query = urllib.parse.urlencode({key: comment[key] for key in ("file", "size", "x", "y", "w", "h")})
    try:
        with urllib.request.urlopen(f"{SHOT_URL}?{query}", timeout=SHOT_TIMEOUT_S) as reply:  # noqa: S310 (fixed URL)
            png = reply.read(MAX_SHOT_BYTES + 1)
        if len(png) > MAX_SHOT_BYTES or not png.startswith(b"\x89PNG"):
            raise ValueError("not a PNG of a sane size")
        shots = STATE_DIR / "shots"
        shots.mkdir(exist_ok=True)
        (shots / f"{comment['id']}.png").write_bytes(png)
        change_comment({"id": comment["id"]}, lambda c: c.update(shot=f"shots/{comment['id']}.png"))
    except (OSError, ValueError) as error:  # urllib errors are OSErrors
        log.info("artifacts shot skipped id=%s error=%s", comment["id"], error)


def add_comment(body: dict) -> None:
    file = body.get("file")
    text = comment_text(body)
    context = comment_context(body)
    if not isinstance(file, str) or not NAME_RE.fullmatch(file):
        raise ValueError("bad file name")
    size = body.get("size")
    if size not in SIZES:
        raise ValueError(f"size must be one of {', '.join(SIZES)}")
    with state_lock:
        comments = read_state("comments.json", [])
        if len(comments) >= MAX_COMMENTS:
            raise ValueError("too many comments")
        comment = {"id": uuid.uuid4().hex, "file": file, "size": size, "x": coord(body, "x"),
                   "y": coord(body, "y"), "w": coord(body, "w", 1), "h": coord(body, "h", 1),
                   "text": text, **context,
                   "created": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "resolved": False}
        comments.append(comment)
        write_state("comments.json", comments)
    if SHOT_URL and "quote" not in context:  # in the background: the save does not wait for it
        threading.Thread(target=take_shot, args=(dict(comment),), daemon=True).start()


def change_comment(body: dict, change: Callable[[dict], None]) -> None:
    comment_id = body.get("id")
    with state_lock:
        comments = read_state("comments.json", [])
        match = [c for c in comments if c["id"] == comment_id]
        if not match:
            raise ValueError("no such comment")
        change(match[0])
        write_state("comments.json", comments)


def resolve_comment(body: dict) -> None:
    change_comment(body, lambda comment: comment.update(resolved=True))


def edit_comment(body: dict) -> None:
    text = comment_text(body)

    def change(comment: dict) -> None:
        comment["text"] = text
        comment.pop("revised", None)

    change_comment(body, change)


def not_yet_comment(body: dict) -> None:
    """Claude's revision did not do it: the comment is open again for the next round."""
    change_comment(body, lambda comment: comment.pop("revised", None))


POST_ROUTES: Final = {
    "/api/layout": save_layout,
    "/api/comments": add_comment,
    "/api/comments/resolve": resolve_comment,
    "/api/comments/not-yet": not_yet_comment,
    "/api/comments/edit": edit_comment,
}


class Handler(http.server.BaseHTTPRequestHandler):
    last_request = time.monotonic()

    def send(self, status: int, body: bytes, content_type: str, csp: str = PAGE_CSP,
             cache: str = "no-cache") -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", csp)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, location: str) -> None:
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_json(self, status: int, value: object) -> None:
        self.send(status, json.dumps(value).encode(), "application/json")

    def do_GET(self) -> None:
        Handler.last_request = time.monotonic()
        url = urllib.parse.urlsplit(self.path)
        path = url.path
        if path == "/":  # old links keep working, with their ?project=
            project = urllib.parse.parse_qs(url.query).get("project", [""])[0]
            self.redirect(f"/canvas/{urllib.parse.quote(project, safe='')}" if project else "/canvas")
        elif path.startswith("/canvas/"):  # /canvas/<project>[/<screen>]: the page reads it
            self.send(200, (STATIC_DIR / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path in STATIC_FILES:
            file, content_type = STATIC_FILES[path]
            self.send(200, (STATIC_DIR / file).read_bytes(), content_type)
        elif path == "/api/board":
            self.send_json(200, board(urllib.parse.parse_qs(url.query).get("project", [""])[0]))
        elif path == "/api/open":
            project = urllib.parse.parse_qs(url.query).get("project", [""])[0]
            self.send_json(200, {"open": canvas_open(project)})
        elif shot := SHOT_PATH_RE.fullmatch(path):
            try:
                body = (STATE_DIR / "shots" / f"{shot[1]}.png").read_bytes()
            except FileNotFoundError:
                self.send(404, b"not found", "text/plain; charset=utf-8")
                return
            # one picture per comment id, never changed: the dialogs re-render often
            self.send(200, body, "image/png", cache="private, max-age=86400, immutable")
        elif path.startswith("/files/"):
            try:
                body = artifact_path(path.removeprefix("/files/")).read_bytes()
            except (ValueError, FileNotFoundError):
                self.send(404, b"not found", "text/plain; charset=utf-8")
                return
            self.send(200, body + PLAY_TAG, "text/html; charset=utf-8", ARTIFACT_CSP)
        else:
            self.send(404, b"not found", "text/plain; charset=utf-8")

    def do_POST(self) -> None:
        Handler.last_request = time.monotonic()
        route = POST_ROUTES.get(urllib.parse.urlsplit(self.path).path)
        if route is None:
            self.send_json(404, {"error": "not found"})
            return
        # Only this page may change state: a sandboxed artifact sends Origin "null".
        host = self.headers.get("Host", "")
        origin = urllib.parse.urlsplit(self.headers.get("Origin", "")).netloc
        if not host or origin != host or self.headers.get("Sec-Fetch-Site") == "cross-site":
            self.send_json(403, {"error": "wrong origin"})
            return
        length = self.headers.get("Content-Length", "")
        if not length.isdecimal() or int(length) > MAX_BODY_BYTES:
            self.send_json(413, {"error": f"body needs a Content-Length up to {MAX_BODY_BYTES}"})
            return
        try:
            body = json.loads(self.rfile.read(int(length)))
            if not isinstance(body, dict):
                raise ValueError("body must be a JSON object")
            route(body)
        except ValueError as error:  # json.JSONDecodeError is a ValueError
            self.send_json(400, {"error": str(error)})
            return
        self.send_json(200, {"ok": True})

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 (stdlib name)
        log.debug("http %s", format % args)


def stop_when_idle(server: http.server.ThreadingHTTPServer) -> None:
    while time.monotonic() - Handler.last_request < IDLE_MINUTES * 60:
        time.sleep(30)
    log.info("artifacts idle minutes=%s, stopping", IDLE_MINUTES)
    server.shutdown()


CODE_CHECK_S: Final = 1


def watch_code() -> None:
    """server.py changed (mounted from the repo): start again on the new code."""
    me = pathlib.Path(__file__)
    start = me.stat().st_mtime
    while True:
        time.sleep(CODE_CHECK_S)
        try:
            changed = me.stat().st_mtime != start
        except OSError:  # mid-save
            continue
        if changed:
            log.info("artifacts code changed, restarting")
            os.execv(sys.executable, [sys.executable, str(me)])


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    server = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler)  # noqa: S104 (in a container)
    threading.Thread(target=stop_when_idle, args=(server,), daemon=True).start()
    threading.Thread(target=watch_code, daemon=True).start()
    log.info("artifacts ready port=%s dir=%s", PORT, ARTIFACTS_DIR)
    server.serve_forever()


if __name__ == "__main__":
    main()
