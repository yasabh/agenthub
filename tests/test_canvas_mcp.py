#!/usr/bin/env python3
"""Quick tests without dependencies:  python3 tests/test_canvas_mcp.py"""
from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parents[1]
TMP = pathlib.Path(tempfile.mkdtemp())
(TMP / "data").mkdir()
(TMP / "state").mkdir()
os.environ["ARTIFACTS_DIR"] = str(TMP / "data")
os.environ["STATE_DIR"] = str(TMP / "state")
sys.path.insert(0, str(REPO / "artifacts"))

import canvas_mcp  # noqa: E402

failed = 0


def check(name: str, got, want):
    global failed
    if got == want:
        print(f"  ok    {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}: got {got!r}, want {want!r}")


def call(tool: str, arguments: dict) -> tuple[str, bool]:
    reply = canvas_mcp.answer({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                               "params": {"name": tool, "arguments": arguments}})
    return reply["result"]["content"][0]["text"], reply["result"]["isError"]


comments = [
    {"id": "a1", "file": "shop.admin-home.html", "text": "tighter", "resolved": False},
    {"id": "b2", "file": "shop-home.html", "text": "bigger logo", "resolved": False, "shot": "shots/b2.png"},
    {"id": "c3", "file": "shop.admin-login.html", "text": "done", "resolved": True},
]
(TMP / "state" / "comments.json").write_text(json.dumps(comments))

print("protocol")
init = canvas_mcp.answer({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                          "params": {"protocolVersion": "2025-03-26"}})["result"]
check("echoes the client's protocol version", init["protocolVersion"], "2025-03-26")
check("rules come as instructions", "Never resolve a comment" in init["instructions"], True)
check("instructions name the folder", str(TMP / "data") in init["instructions"], True)
check("browser rules too", "new tab" in init["instructions"], True)
check("notification gets no reply", canvas_mcp.answer({"jsonrpc": "2.0", "method": "notifications/initialized"}), None)
check("three tools", [t["name"] for t in canvas_mcp.answer(
    {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})["result"]["tools"]],
    ["canvas_open", "canvas_comments", "canvas_revised"])
check("unknown method", canvas_mcp.answer({"jsonrpc": "2.0", "id": 3, "method": "x"})["error"]["code"], -32601)
check("no tool to resolve", canvas_mcp.answer({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                                               "params": {"name": "canvas_resolve"}})["error"]["code"], -32602)

print("comments")
text, err = call("canvas_comments", {})
check("all open comments", [c["id"] for c in json.loads(text)], ["a1", "b2"])
text, err = call("canvas_comments", {"project": "shop.admin"})
check("shot path is the host path", json.loads(call("canvas_comments", {})[0])[1]["shot"],
      str(TMP / "state" / "shots" / "b2.png"))
check("one app's comments", [c["id"] for c in json.loads(text)], ["a1"])
check("project groups like the canvas", canvas_mcp.project_of("shop-home-opt-a.html"), "shop")
text, err = call("canvas_comments", {"project": "Shop Admin"})
check("bad project refused", err, True)

print("revised")
text, err = call("canvas_revised", {"id": "a1", "note": "spacing 16 -> 8"})
check("marks it", (text, err), ("marked revised", False))
saved = {c["id"]: c for c in json.loads((TMP / "state" / "comments.json").read_text())}
check("note saved", saved["a1"]["revised"]["note"], "spacing 16 -> 8")
check("never resolves", saved["a1"]["resolved"], False)
check("resolved one refused", call("canvas_revised", {"id": "c3", "note": "x"}), ("comment is already resolved", True))
check("unknown id refused", call("canvas_revised", {"id": "zz", "note": "x"}), ("no such comment", True))
check("empty note refused", call("canvas_revised", {"id": "a1", "note": " "})[1], True)

print("open")
ran: list[list[str]] = []


def fake(cmd: list[str], cwd: str | None) -> tuple[int, str]:
    ran.append(cmd)
    return 0, ""


up = iter([False, True])
canvas_mcp.shutil.which = lambda name: "/mnt/c/cmd.exe"
out = canvas_mcp.canvas_open({"project": "shop.admin"}, runner=fake, is_up=lambda: next(up),
                             shown=lambda p: False)
check("starts the container when off", ran[0][:4], ["docker", "--context", "default", "compose"])
check("opens the project's canvas", ran[1][-1], "http://127.0.0.1:8090/canvas/shop.admin")
check("says what it did", out, "canvas started; opened http://127.0.0.1:8090/canvas/shop.admin on Windows")
ran.clear()
canvas_mcp.canvas_open({"project": "shop"}, runner=fake, is_up=lambda: True, shown=lambda p: False)
check("running canvas: only opens", len(ran), 1)
ran.clear()
out = canvas_mcp.canvas_open({"project": "shop"}, runner=fake, is_up=lambda: True, shown=lambda p: True)
check("open tab: no new tab", ran, [])
check("open tab: says so", out.startswith("the canvas is already open"), True)
check("open tab: gets a notice", set(canvas_mcp.server.read_state("notices.json", {})["shop"]), {"id", "at"})
for bad in ["shop&calc", "../x", "a.b.c", ""]:
    try:
        canvas_mcp.canvas_open({"project": bad}, runner=fake, is_up=lambda: True)
        check(f"refuses {bad!r}", "no error", "error")
    except ValueError:
        check(f"refuses {bad!r}", ran, [])

print("stdio")
lines = "\n".join(json.dumps(m) for m in [
    {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
    {"jsonrpc": "2.0", "method": "notifications/initialized"},
    {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}]) + "\nnot json\n"
done = subprocess.run([sys.executable, str(REPO / "artifacts" / "canvas_mcp.py")], input=lines,
                      capture_output=True, text=True, timeout=10, env=os.environ, check=False)
replies = [json.loads(line) for line in done.stdout.splitlines()]
check("one reply per request, parse error last", [r.get("id") for r in replies], [1, 2, None])

print("all passed" if not failed else f"{failed} failed")
sys.exit(1 if failed else 0)
