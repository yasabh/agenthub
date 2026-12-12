#!/usr/bin/env python3
"""Quick tests without dependencies:  python3 tests/test_artifacts.py"""
from __future__ import annotations

import http.client
import http.server
import json
import os
import pathlib
import sys
import tempfile
import threading

REPO = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.mkdtemp())
(TMP / "data").mkdir()
(TMP / "state").mkdir()
os.environ["ARTIFACTS_DIR"] = str(TMP / "data")
os.environ["STATE_DIR"] = str(TMP / "state")
PNG = b"\x89PNG\r\n\x1a\nfake"
shot_asks: list[str] = []


class FakeShot(http.server.BaseHTTPRequestHandler):
    """Stands in for the browser helper's shot service."""

    def do_GET(self) -> None:
        shot_asks.append(self.path)
        self.send_response(200)
        self.send_header("Content-Length", str(len(PNG)))
        self.end_headers()
        self.wfile.write(PNG)

    def log_message(self, *args) -> None:
        pass


shot_httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FakeShot)
threading.Thread(target=shot_httpd.serve_forever, daemon=True).start()
os.environ["SHOT_URL"] = f"http://127.0.0.1:{shot_httpd.server_port}/shot"
sys.path.insert(0, str(REPO / "artifacts"))

import server  # noqa: E402

failed = 0


def check(name: str, got, want):
    global failed
    if got == want:
        print(f"  ok    {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}: got {got!r}, want {want!r}")


httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
threading.Thread(target=httpd.serve_forever, daemon=True).start()
HOST = f"127.0.0.1:{httpd.server_port}"


def request(method: str, path: str, body: object = None, headers: dict | None = None):
    conn = http.client.HTTPConnection(HOST, timeout=5)
    data = None if body is None else json.dumps(body).encode()
    conn.request(method, path, body=data, headers=headers or {})
    response = conn.getresponse()
    return response.status, response.getheaders(), response.read()


def post(path: str, body: object, origin: str = f"http://{HOST}"):
    status, _, data = request("POST", path, body, {"Origin": origin, "Content-Type": "application/json"})
    return status, json.loads(data)


def board() -> dict:
    return json.loads(request("GET", "/api/board")[2])


(TMP / "data" / "a.html").write_text(
    '<title>\n Sign-in &amp; tasks </title><a href="b.html">next</a> <a href="gone.html">x</a>')
(TMP / "data" / "b.html").write_text("<p>b</p>")
(TMP / "data" / "notes.txt").write_text("not an artifact")
(TMP / "secret.html").write_text("outside")
(TMP / "data" / "link.html").symlink_to(TMP / "secret.html")

print("naming")
for name, expected in [("abdyas-home.html", True), ("abdyas-home-opt-a.html", True),
                       ("gatekeeper-login-error.html", True), ("shop.admin-home.html", True),
                       ("shop.admin.x-home.html", False), ("shop.admin.html", False), ("abdyas-home-a.html", False),
                       ("Abdyas-Home.html", False), ("abdyas_home.html", False), ("home.html", False)]:
    check(name, server.standard_name(name), expected)

print("board")
files = {f["name"]: f for f in board()["files"]}
check("only plain .html files, no symlink", sorted(files), ["a.html", "b.html"])
check("links only to files that exist", files["a.html"]["links"], ["b.html"])
check("title from <title>, unescaped, one line", files["a.html"]["title"], "Sign-in & tasks")
check("no <title>: name without .html", files["b.html"]["title"], "b")

print("files")
status, headers, body = request("GET", "/files/a.html")
csp = dict(headers)["Content-Security-Policy"]
check("artifact served", status, 200)
check("artifact sandboxed", csp.startswith("sandbox allow-scripts"), True)
check("sandbox keeps the page origin out", "allow-same-origin" in csp, False)
check("play.js added for the viewer", body.endswith(server.PLAY_TAG), True)
check("play.js served", request("GET", "/play.js")[0], 200)

print("canvas")
check("canvas page served", request("GET", "/canvas")[0], 200)
check("a page link serves the canvas", request("GET", "/canvas/shop/cart")[0], 200)
status, headers, _ = request("GET", "/?project=shop")
check("/ redirects to the canvas, keeps the project", (status, dict(headers)["Location"]),
      (302, "/canvas/shop"))
check("bare / redirects to the canvas", dict(request("GET", "/")[1])["Location"], "/canvas")
for path in ["/files/../secret.html", "/files/%2e%2e%2fsecret.html", "/files/link.html",
             "/files/notes.txt", "/files/.a.html", "/server.py"]:
    check(f"refused {path}", request("GET", path)[0], 404)

print("layout")
check("saved", post("/api/layout", {"name": "a.html", "x": 10, "y": -20})[0], 200)
check("read back", board()["layout"], {"a.html": {"x": 10, "y": -20}})
print("open canvas")
check("closed before a poll", json.loads(request("GET", "/api/open?project=shop")[2]), {"open": False})
request("GET", "/api/board?project=shop")
check("open after a poll", json.loads(request("GET", "/api/open?project=shop")[2]), {"open": True})
check("other project still closed", json.loads(request("GET", "/api/open?project=cafe")[2]), {"open": False})
check("board has notices", board()["notices"], {})
check("bad name", post("/api/layout", {"name": "../a.html", "x": 1, "y": 1})[0], 400)
check("float refused", post("/api/layout", {"name": "a.html", "x": 1.5, "y": 1})[0], 400)
check("bool refused", post("/api/layout", {"name": "a.html", "x": True, "y": 1})[0], 400)
check("out of range", post("/api/layout", {"name": "a.html", "x": 10**9, "y": 1})[0], 400)

print("comments")
BOX = {"size": "phone", "x": 5, "y": 6, "w": 80, "h": 30}
check("added", post("/api/comments", {"file": "a.html", **BOX, "text": " Fix it "})[0], 200)
comment = board()["comments"][0]
check("text trimmed", comment["text"], "Fix it")
check("box kept", [comment[k] for k in "xywh"], [5, 6, 80, 30])
check("size kept", comment["size"], "phone")
check("no size", post("/api/comments", {"file": "a.html", **BOX, "size": None, "text": "x"})[0], 400)
check("unknown size", post("/api/comments", {"file": "a.html", **BOX, "size": "tv", "text": "x"})[0], 400)
check("no box size", post("/api/comments", {"file": "a.html", "size": "phone", "x": 1, "y": 1, "text": "x"})[0], 400)
check("zero width", post("/api/comments", {"file": "a.html", **BOX, "w": 0, "text": "x"})[0], 400)
check("open", comment["resolved"], False)
check("empty text", post("/api/comments", {"file": "a.html", **BOX, "text": "  "})[0], 400)
check("too long", post("/api/comments", {"file": "a.html", **BOX, "text": "x" * 2001})[0], 400)
check("resolved", post("/api/comments/resolve", {"id": comment["id"]})[0], 200)
check("marked resolved", board()["comments"][0]["resolved"], True)
check("unknown id", post("/api/comments/resolve", {"id": "nope"})[0], 400)
saved = json.loads((TMP / "state" / "comments.json").read_text())
saved[0]["revised"] = {"note": "done", "at": "2026-12-11T20:00:00+0000"}
(TMP / "state" / "comments.json").write_text(json.dumps(saved))
check("revised shown", board()["comments"][0]["revised"]["note"], "done")
check("not yet", post("/api/comments/not-yet", {"id": comment["id"]})[0], 200)
check("revised mark gone", "revised" in board()["comments"][0], False)
check("edited", post("/api/comments/edit", {"id": comment["id"], "text": " Fix more "})[0], 200)
check("edited text trimmed", board()["comments"][0]["text"], "Fix more")
saved = json.loads((TMP / "state" / "comments.json").read_text())
saved[0]["revised"] = {"note": "done", "at": "2026-12-11T20:00:00+0000"}
(TMP / "state" / "comments.json").write_text(json.dumps(saved))
post("/api/comments/edit", {"id": comment["id"], "text": "Again"})
check("edit takes the revised mark away", "revised" in board()["comments"][0], False)
check("edit, empty text", post("/api/comments/edit", {"id": comment["id"], "text": " "})[0], 400)
check("edit, too long", post("/api/comments/edit", {"id": comment["id"], "text": "x" * 2001})[0], 400)
check("edit, unknown id", post("/api/comments/edit", {"id": "nope", "text": "x"})[0], 400)
check("edit, other origin", post("/api/comments/edit", {"id": comment["id"], "text": "x"}, "null")[0], 403)
check("not yet, unknown id", post("/api/comments/not-yet", {"id": "nope"})[0], 400)
check("not yet, other origin", post("/api/comments/not-yet", {"id": comment["id"]}, "null")[0], 403)

print("comment context and shots")
import time  # noqa: E402

asks_before = len(shot_asks)
status, _ = post("/api/comments", {"file": "b.html", **BOX, "text": "on text", "quote": " Sign in "})
check("quote comment added", status, 200)
quoted = board()["comments"][-1]
check("quote stored trimmed", quoted.get("quote"), "Sign in")
element = {"selector": "main > button.primary", "html": "<button class=\"primary\">Go</button>"}
status, _ = post("/api/comments", {"file": "b.html", **BOX, "text": "on a box", "element": element})
check("box comment added", status, 200)
boxed = board()["comments"][-1]
check("element stored", boxed.get("element"), element)
for _ in range(50):
    if "shot" in board()["comments"][-1]:
        break
    time.sleep(0.05)
check("box comment gets a shot", board()["comments"][-1].get("shot"), f"shots/{boxed['id']}.png")
check("shot file saved", (TMP / "state" / "shots" / f"{boxed['id']}.png").read_bytes(), PNG)
check("only the box asked for a shot", len(shot_asks) - asks_before, 1)
check("shot asked with the box", "file=b.html" in shot_asks[-1] and "size=phone" in shot_asks[-1], True)
check("quote comment has no shot", "shot" in quoted, False)
status, headers, body = request("GET", f"/shots/{boxed['id']}.png")
check("shot served", (status, body), (200, PNG))
check("shot cached", "immutable" in dict(headers).get("Cache-Control", ""), True)
check("unknown shot", request("GET", "/shots/" + "0" * 32 + ".png")[0], 404)
check("shot path guarded", request("GET", "/shots/../comments.json")[0], 404)
check("element not an object", post("/api/comments", {"file": "b.html", **BOX, "text": "x", "element": "div"})[0], 400)
check("element html too long", post("/api/comments", {"file": "b.html", **BOX, "text": "x",
      "element": {"selector": "div", "html": "x" * 4001}})[0], 400)
check("quote empty", post("/api/comments", {"file": "b.html", **BOX, "text": "x", "quote": " "})[0], 400)

print("refusals")
check("other origin", post("/api/layout", {"name": "a.html", "x": 1, "y": 1}, "http://evil.test")[0], 403)
check("sandboxed artifact (Origin null)", post("/api/layout", {"name": "a.html", "x": 1, "y": 1}, "null")[0], 403)
check("no origin", request("POST", "/api/layout", {"name": "a.html", "x": 1, "y": 1})[0], 403)
status, _, _ = request("POST", "/api/layout", "x" * 70000, {"Origin": f"http://{HOST}"})
check("body too large", status, 413)
status, _, _ = request("POST", "/api/layout", None, {"Origin": f"http://{HOST}", "Content-Length": "abc"})
check("bad length", status, 413)
check("not JSON object", post("/api/layout", [1, 2])[0], 400)
check("unknown route", post("/api/nope", {})[0], 404)
check("state untouched by refusals", board()["layout"], {"a.html": {"x": 10, "y": -20}})

httpd.shutdown()
print("all passed" if failed == 0 else f"{failed} failed")
sys.exit(1 if failed else 0)
