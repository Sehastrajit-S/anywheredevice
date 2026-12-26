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
# Serves at http://localhost:8895
```

#### HTTPS with Tailscale (recommended)

```bash
tailscale serve --bg --https=8893 http://127.0.0.1:8895
```

Then open `https://your-machine.tail-xxxxx.ts.net:8893/` from any device on your Tailscale network.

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

---

## License

MIT
