# agenthub

Open a Claude session on either of your laptops, from either laptop.

A session runs in tmux on the laptop where it was started, and never moves.
The other laptop opens it over SSH (Tailscale), so there is one writer and no
conflict. Nothing syncs: files, memory and Claude login stay on the laptop
that owns them.

Owner: yasabh. Working rules are in [CLAUDE.md](CLAUDE.md).

## Setup, on each laptop

1. Install `tmux`, `python3`, Claude Code. On Windows, all of this goes inside WSL.
   On macOS, `brew install tmux`, and put `eval "$(/opt/homebrew/bin/brew shellenv)"`
   in `~/.zshenv`: commands run over SSH read only that file, so without it the
   other laptop cannot find `tmux`.
2. Tailscale: `tailscale up --ssh` (a work laptop: ask IT first).
   - macOS: the Tailscale SSH server and serving a folder work only with the
     open-source variant (`brew install tailscale`), not the App Store or
     Standalone app.
   - Windows: install Tailscale **only inside WSL**, where tmux and Claude
     run. Not on Windows too: the two break each other. WSL needs systemd on
     (`[boot]` `systemd=true` in `/etc/wsl.conf`), and must keep running.
   - ACL: only your own devices may SSH to each other.
   - Turn on Tailnet Lock, so only your own devices can add a device.
   - Give each laptop a neutral name (`laptop-a`): HTTPS certificate names are public.
3. Keep the laptop awake while on power: a sleeping laptop cannot be reached.
4. `ln -s "$PWD/sess.py" ~/.local/bin/sess`
5. `sess peer <other-laptop>`: its Tailscale name, or `user@name`.
6. Optional, the same Claude Code look on both laptops (status line, model,
   effort, theme from `claude/`). Move your own `~/.claude/settings.json` and
   `~/.claude/statusline.py` aside first, then:
   `for f in settings.json statusline.py; do ln -s "$PWD/claude/$f" ~/.claude/$f; done`
7. Optional, Windows: a "Claude Code" profile in Windows Terminal that opens
   Claude Code in WSL `~` (font size 10). From WSL, in this folder:
   `d="$(wslpath "$(cmd.exe /c echo %LOCALAPPDATA% 2>/dev/null | tr -d '\r')")/Microsoft/Windows Terminal/Fragments/agenthub"; mkdir -p "$d" && cp windows-terminal/claude.json "$d/"`
   Then restart Windows Terminal. After editing the file, copy it again.

## Use

| Command | What it does |
|---|---|
| `sess` | list sessions on this laptop and its peers |
| `sess new` | in a project folder: start the session, or reattach; continues the last chat |
| `sess new --name x` | same, when the folder name is not lowercase `a-z 0-9 - _` |
| `sess open myproject` | attach here, or over SSH on the laptop where it runs |
| `sess open myproject --on laptop-b` | when both laptops have a session with that name |
| `sess send shot.png myproject` | copy a file to `~/sess-inbox/` on the laptop running the session, and type its path in the prompt |

Detach from tmux with `Ctrl-b d`; the session keeps running.

From a phone: in the session type `/rc` (Claude Code Remote Control), then open
it in the Claude app, tab Code, signed in to the same account as that laptop.
This goes through Anthropic's servers, and a Team or Enterprise account needs
its admin to allow it.

## A second Claude account on one laptop

Claude Code supports one login per config folder (`CLAUDE_CONFIG_DIR`). Use a
second account only in folders that belong to that account, e.g. personal
projects on a work laptop, never in work folders.

1. Once: `CLAUDE_CONFIG_DIR=~/.claude-b claude`, then `/login` with the other account.
2. In that project folder: `CLAUDE_CONFIG_DIR=~/.claude-b claude remote-control`.
3. On the phone, signed in to that account: Claude app, tab Code, start a session.
   New sessions always run in the folder where the server started.

## Helpers: artifact canvas and browser

Two containers in `compose.yaml`, off by default. Start one when a session needs
it; it stops itself after 30 idle minutes and stays off.

| Helper | What it is | Open |
|---|---|---|
| `artifacts` | The HTML files in `~/sess-mockups/`, one project at a time (`<project>[.<app>]-<screen>.html`; `shop.admin` shows as "shop: admin"), as frames on a canvas: drag, arrows for links between files, Play to click through at Desktop, Tablet or Phone size, comments drawn on the page in Play (listed in a side panel on the canvas, numbered across sizes) | `http://127.0.0.1:8090/canvas/<project>` (a page in Play: `/canvas/<project>/<screen>`) |
| `browser` | Chromium that Claude drives (Playwright MCP), which you watch or log in to through noVNC | `http://127.0.0.1:6080/vnc.html` |

Once, on each laptop:

1. Docker Engine in WSL (or Docker on macOS).
2. `mkdir -p ~/sess-mockups ~/.local/share/sess-artifacts`
3. In this folder: `printf 'HOST_UID=%s\nHOST_GID=%s\n' "$(id -u)" "$(id -g)" > .env`
4. `claude mcp add --scope user --transport http browser http://127.0.0.1:8931/mcp`
5. `claude mcp add --scope user canvas -- python3 "$PWD/artifacts/canvas_mcp.py"`: the canvas
   and browser rules reach every session as MCP instructions, even while the canvas is off; tools to open
   a project's canvas (starts it if off), list open comments and mark one revised.

Use:

- Start: `docker --context default compose up -d --build artifacts` (or `browser`).
- Stop now: `docker --context default compose stop artifacts` (or `browser`).
- Ask Claude to save mockups in `~/sess-mockups/`, never in a project folder.
- Comments are kept in `~/.local/share/sess-artifacts/comments.json`; say
  "revisi" and Claude works through the open ones.
- A comment on selected text keeps that text; a drawn box keeps the element under it and,
  while the browser helper runs, a picture of the box (`shots/<id>.png`, from its shot service on 8932).
- Started the browser after the session? Run `/mcp` in Claude to reconnect.
- In the browser, log in only to accounts Claude may use: never a work account.
  A web page can carry instructions meant for Claude.

Idle means: no canvas tab open (`artifacts`); nobody connected to MCP or noVNC
(`browser`). Logins live in the `browser-profile` volume; never copy or back it up.

From the other laptop, once on the laptop running them (only your tailnet can open it):
`sudo tailscale serve --bg 8090`, then open `https://<that-laptop>.<tailnet>.ts.net/canvas`.
Stop with `sudo tailscale serve reset`. Never `tailscale funnel`: that puts it on
the internet. noVNC and MCP stay on this laptop.

## Test

```bash
python3 tests/test_sess.py
python3 tests/test_artifacts.py
python3 tests/test_canvas_mcp.py
```

## Limits

- A laptop that is off: its sessions cannot be opened until it is back.
- Usage is billed to the Claude account of the laptop running the session.
- What a remote session shows on screen is seen on the other laptop, but no
  file is copied, except one you send with `sess send`.
- `~/sess-inbox/` is never cleaned up; delete old files by hand.

## Open questions

- Tailscale SSH inside WSL is not in Tailscale's docs: try it first.
- Does a `remote-control` server started with `CLAUDE_CONFIG_DIR` show up under
  that folder's account? Likely, but not stated in the docs: check once.
- Not yet tried on two real laptops.
- Does `tailscale serve` pass the browser's `Host` through? The canvas refuses a
  save whose `Origin` differs from `Host`: check once from the other laptop.
- Does Claude Code keep its MCP connection open while a session runs? If not,
  the browser helper stops after 30 minutes without a browser action.
- Does closing every WSL window stop WSL, and tmux with it? Not yet checked.
