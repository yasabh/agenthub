#!/usr/bin/env python3
"""Canvas MCP server (stdio): the canvas and browser rules as instructions, plus three tools.

Claude Code starts it per session, so the rules load even while the canvas container is
off. It works on the host copies of the folders the container mounts:

    ARTIFACTS_DIR  default ~/sess-mockups                 (the mockup files)
    STATE_DIR      default ~/.local/share/sess-artifacts  (comments.json)

Tools:
    canvas_open      start the canvas container if it is off, open a project's canvas; one
                     already open gets a notice instead of a new tab
    canvas_comments  open comments, with the ones already marked revised
    canvas_revised   mark a comment revised (the user resolves it, never Claude)

Register once:  claude mcp add --scope user canvas -- python3 <repo>/artifacts/canvas_mcp.py
Protocol: JSON-RPC 2.0, one message per line on stdin/stdout (MCP stdio transport).
comments.json is read and replaced whole, as the container does; a mark and a click on the
canvas in the same instant could drop one of them (the container's lock is in-process only).
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
import urllib.request
import uuid
from collections.abc import Callable
from typing import Final

REPO: Final = pathlib.Path(__file__).resolve().parents[1]
os.environ.setdefault("ARTIFACTS_DIR", str(pathlib.Path.home() / "sess-mockups"))
os.environ.setdefault("STATE_DIR", str(pathlib.Path.home() / ".local/share/sess-artifacts"))
sys.path.insert(0, str(REPO / "artifacts"))

import server  # noqa: E402  (one source for the port, folders and comments.json writes)

CANVAS: Final = f"http://127.0.0.1:{server.PORT}"
# The project part of a mockup name: <project>[.<app>]. It reaches cmd.exe, so nothing else.
PROJECT_RE: Final = re.compile(r"[a-z0-9]+(?:\.[a-z0-9]+)?")
MAX_NOTE_CHARS: Final = 300
PROTOCOL: Final = "2025-06-18"

INSTRUCTIONS: Final = f"""Canvas: the user reviews mockups on it. Rules for every session:
- A mockup is one static HTML file per screen in {server.ARTIFACTS_DIR}, dark theme only,
  screens linked with <a href="other.html"> so the canvas draws the flow. Never a claude.ai artifact.
- Name: <project>[.<app>]-<screen>[-<state>][-opt-<x>].html, lowercase words joined by "-".
  Add .<app> when one project has several apps: each gets its own canvas, shown as "project: app".
  <title> follows the name, e.g. "shop · Home · Option A". The canvas tags any other name.
- Fonts and images go in as data: URLs (the canvas blocks other origins).
- Check each screen in the browser helper at 1440x900, 1024x768 and 390x844 in a NEW tab
  (http://artifacts:{server.PORT}/files/<name>.html from there), close it after. Never navigate
  the user's tab: an open canvas reloads changed files by itself.
- After making or changing a mockup, call canvas_open with its project and say so.
- On "revisi": canvas_comments, fix each comment at its size, then canvas_revised with a one-line
  note. Never resolve a comment: the user resolves it or sends it back.
  A comment made on selected text has "quote"; a drawn box has "element" (selector + HTML) and
  usually "shot", a PNG of the box outlined in blue: Read it before changing the spot.
- Once the user picks an option, delete the other option files.

Browser: the "browser" MCP (Playwright, Chromium in the agenthub container) is the only browser.
- Never the built-in browser, the Chrome extension or a headless Edge/Chrome.
- Each time you open or navigate it, also open the viewer for the user:
  cd /mnt/c && cmd.exe /c start "" "http://127.0.0.1:6080/"  (escape & as ^&)
- It is shared by every session: work in a new tab and close it after; never use another
  session's tab.
- Off (it stops after 30 idle minutes)? Start it:
  docker --context default compose up -d browser  (in {REPO}), then the user runs /mcp."""

TOOLS: Final = [
    {"name": "canvas_open",
     "description": ("Start the canvas if it is off and open a project's canvas in the user's "
                    "browser; if a tab already shows it, that tab gets a notice instead."),
     "inputSchema": {"type": "object", "required": ["project"], "additionalProperties": False,
                     "properties": {"project": {"type": "string",
                                                "description": "<project> or <project>.<app>"}}}},
    {"name": "canvas_comments",
     "description": "Open (unresolved) comments, optionally for one project. Each has id, file, "
                    "size, box, text, quote (selected text) or element + shot (absolute PNG path) for "
                    "a drawn box and, once marked, revised.",
     "inputSchema": {"type": "object", "additionalProperties": False,
                     "properties": {"project": {"type": "string",
                                                "description": "<project> or <project>.<app>"}}}},
    {"name": "canvas_revised",
     "description": "Mark an open comment as revised, with a one-line note of what changed.",
     "inputSchema": {"type": "object", "required": ["id", "note"], "additionalProperties": False,
                     "properties": {"id": {"type": "string"}, "note": {"type": "string"}}}},
]

# Replaced in tests: runs a command, returns (exit code, output).
Runner = Callable[[list[str], str | None], tuple[int, str]]


def run(cmd: list[str], cwd: str | None = None) -> tuple[int, str]:
    done = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=120, check=False)
    return done.returncode, (done.stdout + done.stderr).strip()


def canvas_up() -> bool:
    try:
        with urllib.request.urlopen(f"{CANVAS}/api/board", timeout=2):  # noqa: S310 (fixed local URL)
            return True
    except OSError:
        return False


def canvas_shown(project: str) -> bool:
    """A tab shows this project's canvas now (it polls the board)."""
    try:
        with urllib.request.urlopen(f"{CANVAS}/api/open?project={project}", timeout=2) as reply:  # noqa: S310
            return json.loads(reply.read()).get("open") is True
    except (OSError, ValueError):
        return False


def notify(project: str) -> None:
    """The open canvas shows a notice: Claude changed this project's mockups."""
    notices = server.read_state("notices.json", {})
    notices[project] = {"id": uuid.uuid4().hex, "at": time.time()}
    server.write_state("notices.json", notices)


def project_arg(args: dict, required: bool) -> str | None:
    project = args.get("project")
    if project is None and not required:
        return None
    if not isinstance(project, str) or not PROJECT_RE.fullmatch(project):
        raise ValueError("project must be <project> or <project>.<app>: lowercase letters and digits")
    return project


def canvas_open(args: dict, runner: Runner = run, is_up: Callable[[], bool] = canvas_up,
                shown: Callable[[str], bool] = canvas_shown) -> str:
    project = project_arg(args, required=True)
    notes = []
    up = is_up()
    if up and shown(project):
        notify(project)
        return "the canvas is already open: it shows a notice instead of a new tab"
    if not up:
        code, out = runner(["docker", "--context", "default", "compose", "up", "-d", "artifacts"],
                           str(REPO))
        if code != 0:
            raise RuntimeError(f"could not start the canvas: {out[-300:]}")
        for _ in range(20):
            if is_up():
                break
            time.sleep(0.5)
        notes.append("canvas started")
    url = f"{CANVAS}/canvas/{project}"
    if shutil.which("cmd.exe") is None:  # not WSL: nothing to open it with
        return "; ".join([*notes, f"open {url} yourself"])
    code, out = runner(["cmd.exe", "/c", "start", "", url], "/mnt/c")
    if code != 0:
        raise RuntimeError(f"could not open the browser: {out[-300:]}")
    return "; ".join([*notes, f"opened {url} on Windows"])


def project_of(name: str) -> str:
    """shop.admin-home.html -> shop.admin, as static/state.js groups the canvas."""
    return name.removesuffix(".html").split("-")[0]


def canvas_comments(args: dict) -> str:
    project = project_arg(args, required=False)
    comments = [c for c in server.read_state("comments.json", []) if not c.get("resolved")
                and (project is None or project_of(c["file"]) == project)]
    for comment in comments:  # a path Claude can Read, not one inside the container
        if comment.get("shot"):
            comment["shot"] = str(server.STATE_DIR / comment["shot"])
    return json.dumps(comments, indent=1, ensure_ascii=False) if comments else "no open comments"


def canvas_revised(args: dict) -> str:
    note = args.get("note")
    if not isinstance(note, str) or not note.strip() or len(note) > MAX_NOTE_CHARS:
        raise ValueError(f"note must be 1 to {MAX_NOTE_CHARS} characters")

    def mark(comment: dict) -> None:
        if comment.get("resolved"):
            raise ValueError("comment is already resolved")
        comment["revised"] = {"note": note.strip(), "at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}

    server.change_comment({"id": args.get("id")}, mark)
    return "marked revised"


HANDLERS: Final = {"canvas_open": canvas_open, "canvas_comments": canvas_comments,
                   "canvas_revised": canvas_revised}


def answer(message: dict) -> dict | None:
    """The reply to one JSON-RPC message; None for a notification."""
    method, msg_id = message.get("method"), message.get("id")
    if msg_id is None:
        return None
    if method == "initialize":
        version = (message.get("params") or {}).get("protocolVersion") or PROTOCOL
        result = {"protocolVersion": version, "capabilities": {"tools": {}},
                  "serverInfo": {"name": "canvas", "version": "1.0.0"}, "instructions": INSTRUCTIONS}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        params = message.get("params") or {}
        handler = HANDLERS.get(params.get("name"))
        if handler is None:
            return {"jsonrpc": "2.0", "id": msg_id,
                    "error": {"code": -32602, "message": f"unknown tool {params.get('name')!r}"}}
        try:
            text, is_error = handler(params.get("arguments") or {}), False
        except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
            text, is_error = str(exc), True
        result = {"content": [{"type": "text", "text": text}], "isError": is_error}
    else:
        return {"jsonrpc": "2.0", "id": msg_id,
                "error": {"code": -32601, "message": f"unknown method {method!r}"}}
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def main() -> None:
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}
        else:
            reply = answer(message) if isinstance(message, dict) else None
        if reply is not None:
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
