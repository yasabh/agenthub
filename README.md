# agenthub

Open a Claude session on either of your laptops, from either laptop.

A session runs in tmux on the laptop where it was started, and never moves.
The other laptop opens it over SSH (Tailscale), so there is one writer and no
conflict. Nothing syncs: files, memory and Claude login stay on the laptop
that owns them.

Owner: yasabh. Working rules are in [CLAUDE.md](CLAUDE.md).

## Setup, on each laptop

1. Install `tmux`, `python3`, Claude Code.
2. Tailscale: `tailscale up --ssh` (a work laptop: ask IT first).
   ACL: only your own devices may SSH to each other.
3. `ln -s "$PWD/sess.py" ~/.local/bin/sess`
4. `sess peer <other-laptop>`: its Tailscale name, or `user@name`.

## Use

| Command | What it does |
|---|---|
| `sess` | list sessions on this laptop and its peers |
| `sess new` | in a project folder: start the session, or reattach; continues the last chat |
| `sess new --name x` | same, when the folder name is not lowercase `a-z 0-9 - _` |
| `sess open myproject` | attach here, or over SSH on the laptop where it runs |
| `sess open myproject --on laptop-b` | when both laptops have a session with that name |

Detach from tmux with `Ctrl-b d`; the session keeps running.

## Test

```bash
python3 tests/test_sess.py
```

## Limits

- A laptop that is off: its sessions cannot be opened until it is back.
- Usage is billed to the Claude account of the laptop running the session.
- What a remote session shows on screen is seen on the other laptop, but no
  file is copied.

## Open questions

- Tailscale on the work laptop: not yet asked to IT.
- Not yet tried on two real laptops.
