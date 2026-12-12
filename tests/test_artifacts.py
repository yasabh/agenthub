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
