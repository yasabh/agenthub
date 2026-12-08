# agenthub

`sess.py`: open a Claude session on either laptop, from either laptop. Usage
in the README. Everything in this repo is written in English.

## Rules

1. **Nothing syncs.** A session, its files and memory stay on the laptop that
   started it. The other laptop only attaches over SSH.
2. **This repo is public.** No tokens, company names, project names, hostnames
   or session content in git.
3. **One session, one place.** Never add a path that copies or moves a session
   to another laptop.
4. **Remote is Tailscale SSH only.** No open ports, no cloud relay.
5. **Every name that reaches a shell is validated** (session names, peers):
   the remote shell parses what ssh sends.

## Tests

`python3 tests/test_sess.py`, with temporary paths and a fake runner. Never
test against the real `~/.claude` or `~/.config/sess`.

## Undecided

- If work IT forbids Tailscale: that laptop's sessions are used only there.
