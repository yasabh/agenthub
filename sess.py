#!/usr/bin/env python3
"""sess: open a Claude session on either laptop, from either laptop.

A session runs in tmux on the laptop where it was started, and never moves.
The other laptop opens it over SSH (Tailscale). Nothing syncs: files, memory
and Claude login stay on the laptop that owns them.

    sess peer [<ssh-target>]      list peers, or add one (e.g. laptop-b)
    sess                          list sessions on this laptop and its peers
    sess new [--name N]           start or reattach a session for this folder
    sess open <name> [--on PEER]  attach here, or over SSH where it runs
    sess send <file> <name> [--on PEER]
                                  copy a file (e.g. a screenshot) to the laptop
                                  running <name>, and type its path in the prompt
"""
from __future__ import annotations

import argparse
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time
from typing import Callable, Final

# SSH gives up on a laptop that is off after this long.
SSH_CONNECT_TIMEOUT_SECONDS: Final = 5
# No "." or ":": tmux reads them as window and pane separators in a target.
NAME_RE: Final = re.compile(r"[a-z0-9][a-z0-9_-]{0,63}")
# Never starts with "-", so a peer cannot be read as an ssh option.
SSH_TARGET_RE: Final = re.compile(r"([a-z_][a-z0-9_-]{0,31}@)?[A-Za-z0-9][A-Za-z0-9.-]{0,252}")
# Sent files land in this folder under the home of the laptop running the session.
INBOX: Final = "sess-inbox"
# A sent file's path is typed into a prompt and read by a remote shell: keep it plain.
UNSAFE_FILE_CHARS: Final = re.compile(r"[^A-Za-z0-9._-]")
SAFE_HOME_RE: Final = re.compile(r"/[A-Za-z0-9._/-]+")

Runner = Callable[..., subprocess.CompletedProcess]


def session_name(value: str) -> str:
    if not NAME_RE.fullmatch(value):
        raise argparse.ArgumentTypeError(
            f"bad session name {value!r}: use a-z, 0-9, '-' or '_', at most 64 characters")
    return value


def ssh_target(value: str) -> str:
    if not SSH_TARGET_RE.fullmatch(value):
        raise argparse.ArgumentTypeError(f"bad ssh target {value!r}: use host or user@host")
    return value


def peers_file() -> pathlib.Path:
    return pathlib.Path(os.environ.get("SESS_PEERS_FILE", "~/.config/sess/peers")).expanduser()


def load_peers() -> list[str]:
    """Peers from the local file; a bad line stops everything rather than being skipped."""
    path = peers_file()
    if not path.exists():
        return []
    peers = []
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            peers.append(ssh_target(line))
        except argparse.ArgumentTypeError as error:
            raise SystemExit(f"{path}: {error}") from None
    return peers


def ssh_command(peer: str, *remote: str) -> list[str]:
    """`remote` parts are validated names, safe for the remote shell."""
    return ["ssh", "-o", f"ConnectTimeout={SSH_CONNECT_TIMEOUT_SECONDS}", peer, *remote]


def sessions_on(peer: str | None, run: Runner = subprocess.run) -> list[str] | None:
    """tmux session names on this laptop (peer None) or a peer; None when unreachable."""
    command = ["tmux", "list-sessions", "-F", "#{session_name}"]
    if peer:
        command = ssh_command(peer, *command)
    result = run(command, capture_output=True, text=True)
    if result.returncode == 255:  # ssh itself failed: laptop off or unreachable
        return None
    if result.returncode != 0:  # tmux runs but has no sessions
        return []
    return [name for name in result.stdout.split() if NAME_RE.fullmatch(name)]


def claude_dir() -> pathlib.Path:
    return pathlib.Path(os.environ.get("CLAUDE_CONFIG_DIR", "~/.claude")).expanduser()


def has_history(folder: pathlib.Path) -> bool:
    """Claude Code keeps a folder's chats under projects/<path with non-alnum as '-'>."""
    encoded = re.sub(r"[^A-Za-z0-9]", "-", str(folder))
    return any((claude_dir() / "projects" / encoded).glob("*.jsonl"))


# -- commands (print is the CLI's output, not logging) ----------------------

def cmd_peer(args: argparse.Namespace) -> int:
    peers = load_peers()
    if args.target and args.target not in peers:
        path = peers_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(f"{peer}\n" for peer in [*peers, args.target]))
        peers.append(args.target)
    for peer in peers:
        print(f"  {peer}")
    if not peers:
        print("no peers yet: sess peer <ssh-target>")
    return 0


def cmd_list(_args: argparse.Namespace, run: Runner = subprocess.run) -> int:
    for peer in [None, *load_peers()]:
        label = peer or "this laptop"
        names = sessions_on(peer, run)
        if names is None:
            print(f"{label}: unreachable")
            continue
        print(f"{label}: {', '.join(names) if names else 'no sessions'}")
    return 0


def cmd_new(args: argparse.Namespace) -> int:
    folder = pathlib.Path.cwd().resolve()
    try:
        name = session_name(args.name or folder.name)
    except argparse.ArgumentTypeError as error:
        raise SystemExit(f"{error}; pass --name") from None
    continue_flag = ["--continue"] if has_history(folder) else []
    os.execvp("tmux", ["tmux", "new-session", "-A", "-s", name, "-c", str(folder),
                       "claude", *continue_flag])


def find_session(name: str, run: Runner = subprocess.run) -> str | None:
    """Where `name` runs: None for this laptop, else the peer; refuses when ambiguous."""
    if name in (sessions_on(None, run) or []):
        return None
    found = [peer for peer in load_peers() if name in (sessions_on(peer, run) or [])]
    if not found:
        raise SystemExit(f"no session {name!r} on this laptop or a reachable peer")
    if len(found) > 1:
        raise SystemExit(f"{name!r} runs on {', '.join(found)}: pick one with --on")
    return found[0]


def cmd_open(args: argparse.Namespace, run: Runner = subprocess.run) -> int:
    peer = args.on if args.on else find_session(args.name, run)
    attach = ["tmux", "attach", "-t", args.name]
    if peer is None:
        os.execvp("tmux", attach)
    os.execvp("ssh", ["ssh", "-t", *ssh_command(peer, *attach)[1:]])


def run_or_exit(command: list[str], run: Runner) -> str:
    result = run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"{command[0]} failed: {result.stderr.strip() or result.returncode}")
    return result.stdout


def inbox_name(source: pathlib.Path) -> str:
    """A unique, plain file name: the time stamp keeps a second image.png from
    overwriting the first while Claude may still read it."""
    plain = UNSAFE_FILE_CHARS.sub("-", source.name).lstrip(".-") or "file"
    return f"{time.strftime('%Y%m%d-%H%M%S')}-{plain}"


def remote_inbox(peer: str, run: Runner) -> str:
    """Create the inbox on `peer` and return its absolute path."""
    # "&&" is meant for the remote shell; every other part is a fixed word.
    home = run_or_exit(ssh_command(peer, "mkdir", "-p", INBOX, "&&", "printenv", "HOME"), run)
    home = home.strip()
    if not SAFE_HOME_RE.fullmatch(home):
        raise SystemExit(f"{peer}: home folder {home!r} is not a plain path; send by hand")
    return f"{home}/{INBOX}"


def cmd_send(args: argparse.Namespace, run: Runner = subprocess.run) -> int:
    source = pathlib.Path(args.file).resolve()  # absolute, so scp never reads "a:b" as a host
    if not source.is_file():
        raise SystemExit(f"not a file: {args.file}")
    peer = args.on if args.on else find_session(args.name, run)
    name = inbox_name(source)
    # "=name:" matches that session exactly; tmux would otherwise accept a prefix.
    type_path = ["tmux", "send-keys", "-t", f"={args.name}:"]
    if peer is None:
        inbox = pathlib.Path.home() / INBOX
        inbox.mkdir(exist_ok=True)
        shutil.copyfile(source, inbox / name)
        run_or_exit([*type_path, str(inbox / name), "Space"], run)
    else:
        inbox = remote_inbox(peer, run)
        run_or_exit(["scp", "-o", f"ConnectTimeout={SSH_CONNECT_TIMEOUT_SECONDS}", "--",
                     str(source), f"{peer}:{INBOX}/{name}"], run)
        run_or_exit(ssh_command(peer, *type_path, f"{inbox}/{name}", "Space"), run)
    print(f"sent {source.name} to {args.name} on {peer or 'this laptop'}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="sess", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd")
    sub.add_parser("peer").add_argument("target", nargs="?", type=ssh_target)
    sub.add_parser("list")
    sub.add_parser("new").add_argument("--name")
    open_parser = sub.add_parser("open")
    open_parser.add_argument("name", type=session_name)
    open_parser.add_argument("--on", type=ssh_target, help="peer to open it on")
    send_parser = sub.add_parser("send")
    send_parser.add_argument("file")
    send_parser.add_argument("name", type=session_name)
    send_parser.add_argument("--on", type=ssh_target, help="peer the session runs on")
    args = parser.parse_args(argv)
    handlers = {"peer": cmd_peer, "list": cmd_list, None: cmd_list,
                "new": cmd_new, "open": cmd_open, "send": cmd_send}
    return handlers[args.cmd](args)


if __name__ == "__main__":
    sys.exit(main())
