#!/usr/bin/env python3
"""Quick tests without dependencies:  python3 tests/test_sess.py"""
from __future__ import annotations

import argparse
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


def recording_runner(base, calls: list, home: str, fail: str = ""):
    """Wraps a fake runner: records each command, answers printenv HOME, and makes
    the command named `fail` exit 1."""
    def run(command, **kwargs):
        calls.append(command)
        if command[0] == fail:
            return subprocess.CompletedProcess(command, 1, "", f"{fail} broke")
        if "printenv" in command:
            return subprocess.CompletedProcess(command, 0, f"{home}\n", "")
        if command[0] == "scp" or "send-keys" in command:
            return subprocess.CompletedProcess(command, 0, "", "")
        return base(command, **kwargs)
    return run


class Exec(Exception):
    """Raised by fake_execvp: execvp never returns, so the test must stop there too."""


def fake_execvp(_file, argv):
    raise Exec(argv)


def ran(call) -> list | None:
    """The argv `call` would exec, or None if it did not exec."""
    try:
        call()
    except Exec as exec_call:
        return exec_call.args[0]
    return None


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

    print("commands run (exec captured, nothing really runs)")
    real_execvp = sess.os.execvp
    sess.os.execvp = fake_execvp
    os.chdir(folder)
    check("new with history continues", ran(lambda: sess.main(["new"])),
          ["tmux", "new-session", "-A", "-s", "myproject", "-c", str(folder),
           "claude", "--continue"])
    odd = root / "work" / "Odd Name"
    odd.mkdir()
    os.chdir(odd)
    refused("refuses folder name without --name", lambda: sess.main(["new"]))
    check("new --name, no history", ran(lambda: sess.main(["new", "--name", "odd"])),
          ["tmux", "new-session", "-A", "-s", "odd", "-c", str(odd), "claude"])
    os.chdir(root)
    here = argparse.Namespace(name="myproject", on=None)
    check("open local attaches", ran(lambda: sess.cmd_open(here, run)),
          ["tmux", "attach", "-t", "myproject"])
    remote = ["ssh", "-t", "-o", f"ConnectTimeout={sess.SSH_CONNECT_TIMEOUT_SECONDS}",
              "laptop-b", "tmux", "attach", "-t", "report"]
    found = argparse.Namespace(name="report", on=None)
    check("open on peer goes over ssh", ran(lambda: sess.cmd_open(found, run)), remote)
    check("open --on skips lookup", ran(lambda: sess.main(["open", "report", "--on", "laptop-b"])),
          remote)
    refused("refuses option-like --on",
            lambda: sess.main(["open", "report", "--on", "-oProxyCommand=x"]))
    sess.os.execvp = real_execvp

    print("send")
    shot = root / "My Shot;1.png"
    shot.write_bytes(b"png")
    calls: list = []
    remote_send = recording_runner(run, calls, "/home/me")
    sess.cmd_send(argparse.Namespace(file=str(shot), name="report", on=None), remote_send)
    scp, typed = calls[-2], calls[-1]
    sent_name = scp[-1].split("/")[-1]
    check("file name made plain", re.fullmatch(r"\d{8}-\d{6}-My-Shot-1\.png", sent_name)
          is not None, True)
    check("scp to the peer's inbox", scp[:2] + scp[-3:],
          ["scp", "-o", "--", str(shot), f"laptop-b:sess-inbox/{sent_name}"])
    check("path typed into that exact session", typed[3:],
          ["laptop-b", "tmux", "send-keys", "-t", "=report:",
           f"/home/me/sess-inbox/{sent_name}", "Space"])
    odd_home = recording_runner(run, [], "/home/a b")
    refused("refuses a home path with spaces", lambda: sess.cmd_send(
        argparse.Namespace(file=str(shot), name="report", on=None), odd_home))
    refused("refuses a missing file", lambda: sess.cmd_send(
        argparse.Namespace(file=str(root / "nope.png"), name="report", on=None), remote_send))
    failing = recording_runner(run, [], "/home/me", fail="scp")
    refused("stops when scp fails", lambda: sess.cmd_send(
        argparse.Namespace(file=str(shot), name="report", on=None), failing))
    os.environ["HOME"] = str(root / "home")
    (root / "home").mkdir()
    calls.clear()
    sess.cmd_send(argparse.Namespace(file=str(shot), name="myproject", on=None), remote_send)
    copied = list((root / "home" / "sess-inbox").iterdir())
    check("local: copied into the inbox", [path.read_bytes() for path in copied], [b"png"])
    check("local: path typed", calls[-1],
          ["tmux", "send-keys", "-t", "=myproject:", str(copied[0]), "Space"])

print()
if failed:
    print(f"{failed} tests failed")
    raise SystemExit(1)
print("all tests passed")
