# AnywhereDevice

**Code on any device, from anywhere.**

SSH into any [Tailscale](https://tailscale.com)-connected device from a single terminal interface. Auto-discovers your network, connects via SSH, and drops you into a shell - ready to run [Claude Code](https://claude.ai/code) or anything else.

Works as a **CLI** (`anyd`) on your machine and as a **web terminal** you can open from any browser, including mobile.

---

## Preview

### CLI (`anyd`)

```
 █████╗ ███╗   ██╗██╗   ██╗██╗    ██╗██╗  ██╗███████╗██████╗ ███████╗
██╔══██╗████╗  ██║╚██╗ ██╔╝██║    ██║██║  ██║██╔════╝██╔══██╗██╔════╝
███████║██╔██╗ ██║ ╚████╔╝ ██║ █╗ ██║███████║█████╗  ██████╔╝█████╗
██╔══██║██║╚██╗██║  ╚██╔╝  ██║███╗██║██╔══██║██╔══╝  ██╔══██╗██╔══╝
██║  ██║██║ ╚████║   ██║   ╚███╔███╔╝██║  ██║███████╗██║  ██║███████╗
╚═╝  ╚═╝╚═╝  ╚═══╝   ╚═╝    ╚══╝╚══╝ ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚══════╝
██████╗ ███████╗██╗   ██╗██╗ ██████╗███████╗
██╔══██╗██╔════╝██║   ██║██║██╔════╝██╔════╝
██║  ██║█████╗  ██║   ██║██║██║     █████╗
██║  ██║██╔══╝  ╚██╗ ██╔╝██║██║     ██╔══╝
██████╔╝███████╗ ╚████╔╝ ██║╚██████╗███████╗
╚═════╝ ╚══════╝  ╚═══╝  ╚═╝ ╚═════╝╚══════╝

Code on any device, from anywhere       v2.0.0

──────────────────────────────────────────────────

Devices  3 online

❯ [TS] my-server  user@100.x.x.x  linux
  [M]  my-pc      user@100.x.x.x  windows
  [TS] macbook    user@100.x.x.x  macos

──────────────────────────────────────────────────
  /themes  Color theme
  /quit    Close

  ↑↓ navigate  ⏎ select
```

### Themes

6 built-in color themes - switch anytime with `/themes`:

| Cyber Neon | Hacker | Sunset |
|:---:|:---:|:---:|
| Cyan + Purple | Green terminal | Orange + Red |

| Purple Rain | Ocean | Mono |
|:---:|:---:|:---:|
| Purple on black | Blue tones | Clean grayscale |

### Web + Mobile

Open the web version from any browser. On mobile, a touch toolbar provides navigation buttons and shell shortcuts (Tab, Ctrl+C, arrow keys, Exit).

---

## Features

- **Auto-discovery** - finds all online Tailscale devices automatically
- **Manual devices** - add any SSH-reachable host in `devices.yaml`
- **CLI + Web** - use `anyd` in your terminal or the web UI from any browser
- **Mobile-friendly** - touch toolbar, compact layout, responsive design
- **6 themes** - Cyber Neon, Hacker, Sunset, Purple Rain, Ocean, Mono
- **First-run setup** - interactive wizard detects your SSH keys and configures defaults
- **Full PTY** - proper terminal with resize, colors, and interactive programs
- **Resume Claude Code chats** - `/claude` lists the conversations saved on a device (including the ones the Claude desktop app runs there over SSH) and reopens one with `claude --resume`, e.g. from your phone

---

## Install

### Requirements

- [Node.js](https://nodejs.org) 18+
- [Tailscale](https://tailscale.com) installed and running
- SSH key pair (`~/.ssh/id_ed25519` or similar)
- SSH server enabled on target devices

### Setup

```bash
git clone https://github.com/Sehastrajit-S/anywheredevice.git
cd anywheredevice
npm install
```

### Run the CLI

```bash
npm start
# or install globally:
npm link
anyd
```

First run launches a setup wizard that detects your SSH keys and asks for your default username.

### Run the web server

```bash
npm run web
# Prints a sign-in link: http://localhost:8895/login#<token>
```

Open the printed link, or go to the page and paste the token. The browser stays signed in for 30 days.

#### HTTPS with Tailscale (recommended)

```bash
tailscale serve --bg --https=8893 http://127.0.0.1:8895
```

Then open `https://your-machine.tail-xxxxx.ts.net:8893/` from any device on your Tailscale network and sign in with the token. To skip the token for your own Tailscale account, see [Security](#security).

---

## Configuration

### `devices.yaml`

Created automatically on first run, or copy from `devices.example.yaml`:

```yaml
defaults:
  username: your-username
  privateKey: ~/.ssh/id_ed25519

devices:
  - name: my-server
    host: 192.168.1.100
    port: 22
    username: admin
    auth: key
    privateKey: ~/.ssh/id_ed25519
    defaultDir: /home/admin
    os: linux
```

- **Tailscale devices** are discovered automatically and use the `defaults` section
- **Manual devices** override Tailscale entries if the name or host matches
- `os` should be `linux`, `windows`, or `macos`

### Web server settings

Optional `web:` section in `devices.yaml`. Restart the web server after changing it.

```yaml
web:
  host: 127.0.0.1          # address to listen on (or HOST)
  port: 8895               # (or PORT)
  allowedUsers:            # Tailscale logins that don't need the token
    - you@example.com
  allowedOrigins:          # only for your own reverse proxy / host name
    - https://terminal.example.com
```

### Theme preference

Saved to `.prefs.json` (CLI) or `localStorage` (web). Change anytime via `/themes`.

---

## How it works

```
┌──────────┐     SSH      ┌──────────────┐
│  anyd    │────────────►│  Any device   │
│  (CLI)   │◄────────────│  on Tailscale │
└──────────┘     PTY      └──────────────┘

┌──────────┐  WebSocket   ┌──────────────┐     SSH      ┌──────────────┐
│ Browser  │─────────────►│  Web server  │────────────►│  Any device   │
│ (phone/  │◄─────────────│  (port 8895) │◄────────────│  on Tailscale │
│  desktop)│   xterm.js   └──────────────┘     PTY      └──────────────┘
└──────────┘
```

1. **CLI mode**: `anyd` discovers Tailscale peers, you pick one, it SSHes directly
2. **Web mode**: browser connects via WebSocket to the server, which SSHes to the target device

### Continue a Claude chat on another device

Claude Code saves every conversation on the machine where it ran (`~/.claude/projects/`). That includes the sessions the Claude desktop app runs on a server over SSH, so they are on the server, not in the Claude mobile app.

In the web UI choose **/claude**: it lists the chats on that device, newest first (title, folder, age; `●` marks one that is open right now). Tap a chat, then **Continue this chat** (`claude --resume <id>` in its folder) or **Continue a copy** (`--fork-session`, a new chat with the same history: use it while the chat is still open in the desktop app, because two windows writing to one chat mix up its history). Headless `claude -p` runs are hidden unless you choose *Show headless runs*. Listing needs `python3` on the device (Linux or macOS).

### Android app: Anywhere

`android/` is a native chat app for the same conversations: a drawer of your chats (newest first, `●` = open right now), each one shown as chat bubbles with collapsible tool steps, replies streaming in live, a Stop button, and new chats in a folder you pick. It follows the phone's dark mode.

- Sign in with the server address (e.g. `https://anywhere.magickite`) and the web token; the app sends it as `Authorization: Bearer <token>`.
- Each message runs one turn of Claude Code on the device: `claude -p --resume <id> --permission-mode auto` (auto mode: Claude decides which actions are safe). Chats still open elsewhere offer *Continue a copy* (`--fork-session`).
- If the phone drops the connection (app in the background), Claude finishes the reply on the server; the app reloads the chat when you come back.
- Build: `android/build.sh` (Docker, signed release APK in `android/dist/`); publish the next version on the tailnet with `android/publish.sh "What's new"`. The signing key is `android/keystore/` (gitignored): back it up, or phones can't update in place.

#### Photos and files
The **+** next to the message box attaches photos (Android's photo picker, nothing else on the phone is shared), a new camera photo, or any file: up to 10 per message, 25 MB each. The app uploads them in chunks (`POST /api/uploads`, then `PUT /api/uploads/<id>?offset=n`, 768 KB at most, because nginx takes 1 MB bodies), the server copies them onto the device as `~/.cache/anywhere/uploads/<id>/<name>` (private; folders older than 30 days are cleared), and the message to Claude ends with one `[Attached file: <path>]` line per file. Claude opens them with its Read tool, which shows it images and PDFs as they are, and can copy them into the project. The turn runs with `--add-dir ~/.cache/anywhere/uploads` so reading them needs no approval. In the chat the lines show as thumbnails or file chips again (pictures are read back through `GET /api/attachment`, uploads folder only).

#### Notifications: done, or needs you
The phone gets a notification when Claude finishes or asks you something, also with the app closed. No Google/Firebase: like kite, the app keeps a long poll to the server over the tailnet (`GET /api/notifications?after=<id>&wait=50`) in a foreground service, shown as a silent "Watching for Claude's replies" notification you can hide. Drawer → **Notifications**: on/off, *Chats from this phone*, *Desktop and terminal*, *Send a test*, and *Allow background use* (battery optimisation off, so Android doesn't delay them).

- Chats from the app: the server announces the end of every turn itself. "Needs you" when the reply ends with a question, "Claude stopped" on errors. Not shown for the chat you have open in front of you.
- Desktop app and terminal sessions: Claude Code hooks on the server. `node bin/hooks.js install` adds a `Stop` and a `Notification` hook to `~/.claude/settings.json` (backup in `settings.json.bak-anywhere`; `remove` takes them out, `status` shows them) running `bin/anywhere-hook`, which posts the hook's JSON to `http://127.0.0.1:8895/api/hook` with the token in `.hook-token` (its own token, not the web token; only direct connections from the machine, never through nginx). It never blocks Claude (3 s timeout, always exits 0), skips headless `claude -p` runs (scripts, and the app's own turns), and skips the "waiting for input" reminder that follows every reply. Permission prompts come through as "needs you".
- One turn at a time per chat: a second message to a chat that is still answering (from another phone or a second tap) is refused with a clear message, so two `claude --resume` never write one transcript at once.

Server API used by the app: `POST /api/claude-sessions`, `POST /api/uploads` + `PUT /api/uploads/<id>`, `GET /api/attachment`, `GET /api/notifications`, `POST /api/notifications/test`, `POST /api/claude-transcript` (a chat as messages), and the WebSocket message `{type: "chat", device, text, title?, attachments?: [uploadId], session: {id, cwd, fork} | cwd}` answered with `{type: "chat", event}` events and `{type: "done"}`; `{type: "stop"}` ends the turn.

---

## Security

The web UI gives a shell on your devices, so treat access to it like an SSH key.

- **Sign-in is required.** The Android app sends the same token as a bearer token (a request with no `Origin` header and a valid token is the app; browsers always send `Origin`). A random token is created on first start and saved in `.web-token`. Set `ANYD_TOKEN` (20+ characters) to choose your own. To revoke all sessions, delete `.web-token` (or change `ANYD_TOKEN`) and restart.
- **Hook token.** `.hook-token` (created on first start, mode 600) lets the Claude Code hooks on this machine post notifications, nothing else; `/api/hook` refuses requests that came through a proxy. Override with `ANYD_HOOK_TOKEN` / `ANYD_HOOK_TOKEN_FILE`.
- **Local by default.** The server listens on `127.0.0.1`. Use `tailscale serve` or an HTTPS reverse proxy for remote access. Avoid setting `host: 0.0.0.0`: that is plain HTTP on every network you join.
- **Tailscale sign-in (optional).** Accounts in `allowedUsers` get in without the token, checked with `tailscale whois`. Tagged devices always need the token. The server trusts the last `X-Forwarded-For` address from a proxy on the same machine, so use this only if your proxy sets that header itself (`tailscale serve` does; in nginx use `proxy_set_header X-Forwarded-For $remote_addr;`) and you trust the other local accounts on that machine.
- **Other websites are refused.** Requests must come from the page's own address. `localhost`, IP addresses and `*.ts.net` names work as is; add any other host name to `allowedOrigins`.
- **SSH host keys are remembered** in `.known_hosts.json` on first connection, for both the CLI and web. If a key changes, the connection is refused. After reinstalling a device, remove its line from that file. The first connection is trusted, so make it on a network you trust.

Run the tests with `npm test`.

---

## License

MIT
