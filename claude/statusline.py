#!/usr/bin/env python3
# Claude Code status line:
# model · project[:branch] (every git repo touched this session, a worktree as
# "<repo> (worktree)"; the branch only when it is
# not main/master; red * = not committed, red ↑N = N commits not yet on the remote's
# main, whether unpushed or on a branch not merged) · ctx bar · cost · duration
import json, os, re, subprocess, sys

GRAY, CYAN, YELLOW, RESET = "\033[90m", "\033[36m", "\033[33m", "\033[0m"
GREEN, RED, MAGENTA, BLUE = "\033[32m", "\033[31m", "\033[35m", "\033[34m"
BG = "\033[48;5;236m"  # dark gray bar, sets the status line apart from the chat
L = lambda t: GRAY + t + " " + RESET
CTRL = re.compile(r"[\x00-\x1f\x7f]")
ANSI = re.compile(r"\033\[[0-9;]*m")


def clean(s):
    return CTRL.sub("", str(s))


def git_root(path):
    d = path if os.path.isdir(path) else os.path.dirname(path)
    while d and d != "/":
        if os.path.exists(os.path.join(d, ".git")):
            return d
        d = os.path.dirname(d)
    return None


def repo_name(root):
    """Folder name; a git worktree shows as its main repo's name plus "(worktree)"."""
    dot_git = os.path.join(root, ".git")
    if os.path.isfile(dot_git):  # worktree: ".git" is a file "gitdir: <main>/.git/worktrees/<n>"
        try:
            gitdir = open(dot_git, encoding="utf-8").read().strip().removeprefix("gitdir: ")
            main, sep, _ = gitdir.partition("/.git/worktrees/")
            if sep:
                return os.path.basename(main) + " (worktree)"
        except OSError:
            pass
    return os.path.basename(root)


def git(root, *args):
    return subprocess.run(["git", "--no-optional-locks", "-C", root, *args],
                          capture_output=True, text=True, timeout=1).stdout.strip()


def not_on_main(root):
    """Commits here that the remote's main branch does not have yet; 0 with no remote."""
    try:
        main_ref = git(root, "symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD")
        for ref in filter(None, (main_ref, "origin/main", "origin/master")):
            if git(root, "rev-parse", "-q", "--verify", ref):
                return int(git(root, "rev-list", "--count", f"{ref}..HEAD") or 0)
    except Exception:
        pass
    return 0


def branch(root):
    """The branch, plus a red mark while work is not on the remote yet."""
    try:
        out = subprocess.run(
            ["git", "--no-optional-locks", "-C", root, "status", "--porcelain=v1", "-b"],
            capture_output=True, text=True, timeout=1).stdout.splitlines()
    except Exception:
        return ""
    if not out:
        return ""
    head = out[0][3:].split("...")[0]
    if head.startswith("No commits yet on "):
        head = head[18:]
    ahead = not_on_main(root)
    mark = ("*" if len(out) > 1 else "") + (f" ↑{ahead}" if ahead else "")
    shown = "" if head in ("main", "master") else ":" + YELLOW + clean(head) + RESET
    return shown + (RED + mark + RESET if mark else "")


def touched_paths(transcript, cwd):
    paths = [cwd] if cwd else []
    try:
        with open(transcript, encoding="utf-8", errors="ignore") as f:
            for line in f:
                for m in re.finditer(r'"(?:file_path|notebook_path|cwd)"\s*:\s*"(/[^"]+)"', line):
                    paths.append(m.group(1))
                for m in re.finditer(r'(?:\bcd|\bgit -C)\s+(/[^\s"&;|)\\]+)', line):
                    paths.append(m.group(1))
    except Exception:
        pass
    return paths


def main():
    try:
        d = json.load(sys.stdin)
    except Exception:
        d = {}
    g = lambda *k: (lambda o: o)(__import__("functools").reduce(
        lambda o, x: o.get(x) if isinstance(o, dict) else None, k, d))

    parts = []
    model = g("model", "display_name")
    eff = g("effort", "level") or g("effort") or g("effortLevel")
    if not isinstance(eff, str):
        try:
            st = json.load(open(os.path.expanduser("~/.claude/settings.json")))
            mid = g("model", "id") or ""
            eff = (st.get("modelSettings", {}).get(mid, {}).get("effortLevel")
                   or st.get("effortLevel"))
        except Exception:
            eff = None
    if model:
        parts.append(L("model") + CYAN + clean(model) + RESET
                     + (" " + YELLOW + clean(eff) + RESET if eff else ""))

    cwd = g("workspace", "current_dir") or d.get("cwd") or ""
    roots = []
    for p in touched_paths(d.get("transcript_path") or "", cwd):
        r = git_root(p)
        if r:  # most recently touched last, so the last 4 shown are the ones in use now
            if r in roots:
                roots.remove(r)
            roots.append(r)
    if roots:
        items = []
        for r in roots[-4:]:
            b = branch(r)
            name = clean(repo_name(r))
            items.append(GREEN + name + RESET + b)
        parts.append(L("project") + (GRAY + " · " + RESET).join(items))

    pct = g("context_window", "used_percentage")
    if isinstance(pct, (int, float)) and not isinstance(pct, bool):
        n = max(0, min(8, round(pct / 12.5)))
        c = GREEN if pct < 50 else YELLOW if pct < 80 else RED
        parts.append(L("context") + c + "▓" * n + GRAY + "░" * (8 - n) + c + " %d%%" % round(pct) + RESET)

    cost = g("cost", "total_cost_usd")
    if isinstance(cost, (int, float)) and not isinstance(cost, bool):
        parts.append(L("cost") + MAGENTA + "$%.2f" % cost + RESET)

    ms = g("cost", "total_duration_ms")
    if isinstance(ms, (int, float)) and not isinstance(ms, bool):
        m = int(ms // 60000)
        parts.append(L("time") + BLUE + ("%dh%dm" % (m // 60, m % 60) if m >= 60 else "%dm" % m) + RESET)

    line = " " + (GRAY + " | " + RESET).join(parts) + " "
    # pad to the terminal width (Claude Code passes it in COLUMNS) so the bar spans the line;
    # 4 columns spare: Claude Code cuts a longer line with "…"
    try:
        width = int(os.environ.get("COLUMNS", "")) - 4
    except ValueError:
        width = 0
    line += " " * max(0, width - len(ANSI.sub("", line)))
    # every RESET also clears the background, so re-apply it to keep the bar filled
    print(BG + line.replace(RESET, RESET + BG) + RESET)


main()
