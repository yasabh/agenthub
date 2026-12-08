#!/usr/bin/env python3
"""Quick tests without dependencies:  python3 tests/test_sess.py"""
from __future__ import annotations

import os
import pathlib
import re
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

import sess  # noqa: E402

failed = 0


def check(name: str, got, want):
    global failed
    if got == want:
        print(f"  ok    {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}: got {got!r}, want {want!r}")


def refused(name: str, call) -> None:
    try:
        call()
        check(name, "accepted", "refused")
    except SystemExit:
        check(name, "refused", "refused")


def fake_runner(sessions: dict):
    """Stand-in for subprocess.run: `sessions` maps peer (None = here) to names or 'off'."""
    def run(command, **_kwargs):
        peer = command[3] if command[0] == "ssh" else None
        state = sessions.get(peer, [])
        if state == "off":
            return subprocess.CompletedProcess(command, 255, "", "")
        if not state:
            return subprocess.CompletedProcess(command, 1, "", "no server running")
        return subprocess.CompletedProcess(command, 0, "\n".join(state) + "\n", "")
    return run


with tempfile.TemporaryDirectory() as d:
    root = pathlib.Path(d)
    os.environ["SESS_PEERS_FILE"] = str(root / "peers")
    os.environ["CLAUDE_CONFIG_DIR"] = str(root / "claude")

    print("names")
    for bad in ("x;touch pwned", "../up", "a.b", "-rf", "A", ""):
        refused(f"refuses session {bad!r}", lambda bad=bad: sess.main(["open", bad]))

    print("peers")
    sess.main(["peer", "laptop-b"])
    sess.main(["peer", "me@laptop-c.tail1234.ts.net"])
    sess.main(["peer", "laptop-b"])
    check("added once each", sess.load_peers(), ["laptop-b", "me@laptop-c.tail1234.ts.net"])
    refused("refuses option-like peer", lambda: sess.main(["peer", "-oProxyCommand=x"]))
    (root / "peers").write_text("laptop-b\n-oProxyCommand=x\n")
    refused("refuses a bad line in the peers file", sess.load_peers)
    (root / "peers").write_text("laptop-b\nlaptop-c\n")

    print("listing")
    run = fake_runner({None: ["myproject"], "laptop-b": ["report", "x;bad"], "laptop-c": "off"})
    check("here", sess.sessions_on(None, run), ["myproject"])
    check("peer, junk names dropped", sess.sessions_on("laptop-b", run), ["report"])
    check("peer off", sess.sessions_on("laptop-c", run), None)
    check("tmux without sessions", sess.sessions_on("laptop-x", run), [])

    print("finding")
    check("local wins", sess.find_session("myproject", run), None)
    check("found on peer", sess.find_session("report", run), "laptop-b")
    refused("missing everywhere", lambda: sess.find_session("nope", run))
    both = fake_runner({"laptop-b": ["report"], "laptop-c": ["report"]})
    refused("ambiguous needs --on", lambda: sess.find_session("report", both))

    print("history")
    folder = root / "work" / "myproject"
    folder.mkdir(parents=True)
    check("no history", sess.has_history(folder), False)
    chats = root / "claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(folder))
    chats.mkdir(parents=True)
    (chats / "s1.jsonl").write_text("{}\n")
    check("history found", sess.has_history(folder), True)

    print("new: bad folder name")
    odd = root / "work" / "Odd Name"
    odd.mkdir()
    os.chdir(odd)
    refused("refuses folder name without --name", lambda: sess.main(["new"]))
    os.chdir(root)

print()
if failed:
    print(f"{failed} tests failed")
    raise SystemExit(1)
print("all tests passed")
