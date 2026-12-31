# agy-mobile 📱

> **Untethered AI Engineering Cockpit**: Control, monitor, and approve your desktop Antigravity (`agy`) agent sessions directly from your mobile smartphone or laptop over low-latency WebSockets.

---

## ✨ Features

- **Instant Terminal QR Code Pairing**: On server start, a high-contrast QR code is rendered directly in the PC terminal. Point your phone camera at the screen to immediately connect and authenticate without typing IPs or passwords.
- **Dynamic PC Project Discovery**: Automatically detects local projects (`Next.js`, `Vite`, `Python`, `Rust`, `Go`, etc.) across your PC and presents them on your phone with 1-tap session launching.
- **Bi-directional Low-Latency Protocol**: Live JSON WebSocket event stream with sequence numbers (`seq`) and zero message loss.
- **Event-Sourced Replay Buffer**: Survives mobile browser minimization, screen locks, and Wi-Fi/5G switches. Reconnects and restores your session stream seamlessly.
- **Mobile Terminal Ergonomics**:
  - **Virtual KeyBar**: `[Ctrl+C (Stop)]`, `[Esc]`, `[Tab]`, `[▲ Up]`, `[▼ Down]`, `[Clear]`.
  - **Floating Action Banner**: High-contrast **[Approve (y)]** / **[Reject (n)]** buttons appear with the exact command whenever the agent asks permission.
- **Multi-View Cockpit**:
  - **Terminal View**: Real-time ANSI streaming terminal with auto-scroll and control-code filtering.
  - **Chat View**: Bubble chat view with synchronized streaming assistant text, collapsible git diff blocks (`diff --git`), and formatted tool call cards.
  - **Changes View**: Review every uncommitted file in the project, with line counts and color-coded diffs. Read-only, and refreshes when the agent finishes.
  - **Live Browser View**: Device viewports (Mobile 390px, Tablet 768px, Laptop Full 100%), reload, and external tab popout.
  - **Laptop Split View**: Side-by-side Terminal & Live Browser View toggle for laptop screens.
  - **Projects Catalog**: Searchable project library with framework tags, branch indicators, and active session counters.
- **On-Demand Public Tunneling for Previews**: Integrated tunnel manager supporting Cloudflare Quick Tunnels (`cloudflared`) and SSH remote port forwarding for instant HTTPS previews over cellular data (5G/LTE).
- **Web Push Notifications**: Encrypted alerts on your lock screen show the exact command waiting for approval, or tell you a longer task has finished. Tap one to open that session. Needs HTTPS, see [Push alerts](#push-alerts).
- **Full-Text SQLite History Search**: Search past sessions, titles, and terminal execution logs with instant snippet highlights.
- **Filesystem Security Boundary Guard**: Restricts remote execution to authorized user workspaces and blocks sensitive OS directories.

---

## 🏗️ Architecture & Event Flow

```
Mobile Phone (PWA) / Laptop Browser
       ▲
       │ WebSocket (JSON: prompt, key, approve, resize, interrupt)
       ▼
agy-mobile Server (:4040)
  ├── StreamHub & Replay Buffer (SQLite seq buffer)
  ├── Dynamic Project Scanner (Workspace & git discovery)
  ├── PreviewTunnelManager (Cloudflare tunnel / LAN fallback)
  ├── PushNotificationService (Web Push RFC 8291)
  └── SessionManager
       │
       ▼
   Runner (PTY / Spawn)
       │
       ▼
  agy CLI / PowerShell interactive shell in project directory
```

---

## 🚀 Quick Start

### 1. Launch agy-mobile
Start both the backend server and frontend PWA together:
```bash
npm run dev:all
```
Or start them individually:
```bash
# Terminal 1: Backend server
npm run server:dev

# Terminal 2: Next.js PWA
npm run dev
```

### 2. Pair with Your Phone
1. When the server starts, it prints an ASCII QR code in your terminal:
```
======================================================
🚀 agy-mobile server running at:
   - Local:         http://localhost:4040
   - Network:       http://192.168.1.47:4040

🔐 Authentication Credentials:
   - User Email:    developer@local
   - Mobile PIN:    582910
   - Master Token:  <token>
   - Quick Login:   http://192.168.1.47:3000?token=<token>

📱 SCAN WITH YOUR PHONE CAMERA TO PAIR INSTANTLY:
[ QR CODE ]
======================================================
```
2. Open your phone camera, scan the QR code, and tap the link. You are instantly logged in!

---

## 🌐 Remote Cellular Access (Outside Home Wi-Fi)

### Option A: Tailscale (Recommended & Zero Configuration)
1. Install [Tailscale](https://tailscale.com) on your computer and phone.
2. Log into the same Tailscale account on both devices.
3. Access `http://<PC-Tailscale-IP>:3000` (e.g. `http://100.x.y.z:3000`) or your PC's MagicDNS name from anywhere in the world over 5G/LTE with end-to-end WireGuard encryption!

### Option B: Cloudflare Quick Tunnels
Install `cloudflared` on your PC (`winget install Cloudflare.cloudflared` or `brew install cloudflared`). Previews stay on your local network by default. To expose detected dev servers over public HTTPS tunnels (`https://*.trycloudflare.com`, or localhost.run as a fallback), start the server with `AGY_PUBLIC_PREVIEWS=1`. Anyone with a tunnel URL can open that preview.

---

## Push alerts

Browsers only allow push on HTTPS pages (or `localhost`), so a plain `http://192.168.x.x` address cannot receive alerts. With Tailscale and its HTTPS certificates enabled, serve both ports over HTTPS:

```bash
tailscale serve --bg --https=443 http://localhost:3000
tailscale serve --bg --https=3003 http://localhost:3003
```

Then open `https://<your-pc>.<your-tailnet>.ts.net` on your phone and tap **🔔**. On iPhone, add the app to your Home Screen first and open it from there.

Set `AGY_PUSH_CONTACT` (for example `mailto:you@example.com`) to give push services your own contact address.

---

## 📱 Mobile Controls & Workflow

1. **Browse Projects**: Tap **Projects** in the top navbar to see discovered projects on your computer.
2. **Launch a Session**: Tap **＋ Launch agy** on any project card.
3. **Prompt the Agent**: Type in the bottom composer or use the soft terminal key bar to send `Ctrl+C`, `Esc`, `Tab`, or arrows.
4. **Instant Approvals**: When the agent requests confirmation (`[y/N]` or permission checks), an amber banner appears with **[✓ Approve (y)]** and **[✕ Reject (n)]** buttons.
5. **Switch Sessions**: Swipe across horizontal session tabs to monitor multiple concurrent projects.
6. **Search History**: Tap the **🔍** search icon in the navbar to query past sessions and logs from SQLite.
7. **Lock Screen Alerts**: Tap **🔔** in the top navbar to turn push alerts on or off for this device.
8. **Sign Out**: Tap **🚪 Sign Out** to sign out on this device. Your sessions and their history stay on the PC, and a working agent keeps going. To stop and delete a session, use **✕** on its tab.
