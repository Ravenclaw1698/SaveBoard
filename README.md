# SaveBoard

A lightweight, **Windows `Win + V` style** floating clipboard history popup built for **Linux Fedora** (Wayland / Hyprland & GNOME / X11) using **Electron, React, TypeScript, Tailwind CSS, and SQLite**.

## Features

- **Compact Floating Popup (`360×450`)**: Press `Super + V` to open your clipboard history anywhere; single-click any item (or press `Enter`) to copy it back and immediately dismiss the popup.
- **Text, Links, Color Swatches & Screenshots**: Captures text, URLs, `#hex` / `rgb()` / `hsl()` color values (with live swatches), code snippets, and images/screenshots (with thumbnails).
- **Pin & Clear All**: Pin frequently used items to the top so they stay safe when you click **Clear all**.
- **Native Fedora Wayland Engine**: Uses `wl-paste --watch` and `wl-copy` so clipboard monitoring runs silently in the background and copied items stay pasteable after closing the popup. Automatically skips sensitive password-manager clipboard hints (`CLIPBOARD_STATE=sensitive` and `x-kde-passwordManagerHint`), with automatic Electron fallback on X11.
- **Local SQLite History**: Stores clips persistently in `~/.local/share/saveboard/saveboard.db` (WAL mode) with automatic thumbnail/image management.
- **Reboot-Proof Background Autostart**: Installs a standalone runtime under `~/.local/share/saveboard/app` with Hyprland `exec-once` and XDG autostart support so `Super + V` always works right after login.

## Requirements (Fedora)

- Node.js 20+ and npm (to build)
- `wl-clipboard` (`wl-paste` / `wl-copy` — pre-installed on most Fedora Wayland/Hyprland setups; install via `sudo dnf install wl-clipboard`)

## Quick Start & Install

```bash
git clone https://github.com/Ravenclaw1698/SaveBoard.git
cd SaveBoard
npm install
npm run build
./scripts/install-desktop.sh
```

`install-desktop.sh` installs:
- Standalone runtime at `~/.local/share/saveboard/app`
- Toggle CLI command at `~/.local/bin/saveboard`
- Desktop entry at `~/.local/share/applications/saveboard.desktop`
- XDG autostart entry at `~/.config/autostart/saveboard.desktop`

Start the background daemon right away:

```bash
~/.local/bin/saveboard --daemon
```

## Bind `Super + V`

### Hyprland

Add to `~/.config/hypr/hyprland.conf` (or `~/.config/hypr/UserConfigs/`):

```ini
# Autostart silently on login
exec-once = $HOME/.local/bin/saveboard --daemon

# Toggle popup with Super + V
bindd = SUPER, V, SaveBoard clipboard manager, exec, $HOME/.local/bin/saveboard

# Floating Windows-style card rule (Hyprland 0.53+)
windowrule = match:title ^(SaveBoard)$, float on, center on, pin on, size 360 450, border_size 0, no_shadow on
```

### GNOME (Fedora Workstation)

Open **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts** and bind **`Super + V`** to:

```text
/home/<your-user>/.local/bin/saveboard
```

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| Click / `Enter` | Copy item and hide popup |
| `↑` / `↓` or `Ctrl+K` / `Ctrl+J` | Move selection |
| Type anywhere | Filter history |
| `Esc` | Clear search / Hide popup |

## Development

```bash
npm run dev       # Vite HMR + Electron
npm run typecheck # TypeScript check
npm run build     # Production build
```
