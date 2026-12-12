# agenthub

`sess.py`: open a Claude session on either laptop, from either laptop. Usage
in the README. Everything in this repo is written in English.

## Rules

1. **Nothing syncs.** A session, its files and memory stay on the laptop that
   started it. The other laptop only attaches over SSH.
2. **This repo is public.** No tokens, company names, project names, hostnames
   or session content in git.
3. **One session, one place.** The only copy is `sess send`: one file the user
   names, into `~/sess-inbox/`. Never add a path that copies or moves a session
   to another laptop.
4. **Remote is Tailscale only:** SSH, plus `tailscale serve` of the artifacts
   port (8090) and nothing else. Never `funnel`, no open ports, no cloud relay;
   container ports bind to `127.0.0.1`.
5. **Every name that reaches a shell is validated** (session names, peers):
   the remote shell parses what ssh sends.

## Tests

`python3 tests/test_sess.py`, `tests/test_artifacts.py` and `tests/test_canvas_mcp.py`, with
temporary paths and a fake runner. Never
test against the real `~/.claude` or `~/.config/sess`.

## Undecided

- If work IT forbids Tailscale: that laptop's sessions are used only there.
