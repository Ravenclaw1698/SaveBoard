<div align="center">

# SaveBoard

**A lightweight, native Rust floating clipboard manager for Linux — inspired by Windows `Win + V`.**

[![Rust](https://img.shields.io/badge/Rust-2021-orange?style=flat-square&logo=rust)](https://www.rust-lang.org/)
[![Platform](https://img.shields.io/badge/Linux-Wayland%20%7C%20X11-blue?style=flat-square&logo=linux)](https://wayland.freedesktop.org/)
[![SQLite](https://img.shields.io/badge/Storage-SQLite%20WAL-0f80cc?style=flat-square&logo=sqlite)](https://www.sqlite.org/)
[![Compositors](https://img.shields.io/badge/Hyprland%20%7C%20GNOME%20%7C%20KDE-supported-6366f1?style=flat-square)](#desktop-integration)

*Single ~7 MB native binary · ~7 MB idle RAM · Zero Electron or Node.js runtime*

</div>

---

## Overview

**SaveBoard** brings fast, distraction-free clipboard history to Linux desktops. It uses a split single-binary architecture designed specifically for Wayland compositors (Hyprland, Sway, GNOME, KDE) and X11:

- **Headless Background Daemon (`saveboard --daemon`)** — quietly monitors your clipboard in the background (~7 MB RSS), deduplicating and persisting entries to a local SQLite database with zero GPU overhead.
- **On-Demand Floating Popup (`saveboard`)** — opens a compact `360 × 450` dark-glass overlay on `Super + V`. Click any entry (or press `Enter`) to copy it back to the system clipboard and dismiss the popup immediately.

---

## Quick Install (Linux)

### Standard Install (Fedora, Ubuntu/Debian, Arch)

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash
```

### Hyprland Auto-Setup

Automatically installs SaveBoard **and** adds the `Super + V` keybind, floating window rule, and login `exec-once` autostart:

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- --hyprland
```

### Uninstall

Removes the binary, desktop entry, and autostart entry while preserving your SQLite history (pass `--purge` to delete saved history and cached images as well):

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- --uninstall
```

---

## Key Features

- **Windows `Win + V` Ergonomics** — Compact `360 × 450` floating card with instant search, keyboard navigation, and single-click copy-and-close behavior.
- **Rich Clip Support** — Captures plain text, URLs, code snippets, CSS color values (`#hex`, `rgb()`, `rgba()`, `hsl()`, `hsla()` rendered with live color swatches), and images/screenshots (stored with resized PNG thumbnails).
- **Pin & Clear All** — Pin important clips to the top so they persist across **Clear all** and automatic history pruning.
- **Native Wayland Support** — Powered by `wl-paste --watch` and `wl-copy` so clipboard monitoring runs reliably in the background and selected clips stay pasteable after the popup closes. Includes automatic `xclip` fallback on X11.
- **Privacy-Aware Capture** — Automatically ignores sensitive clipboard entries marked by password managers (`CLIPBOARD_STATE=sensitive`, `x-kde-passwordManagerHint`, KeePass, and Bitwarden hints).
- **Zero External Runtime** — Compiles into a single stripped ELF binary (~7 MB) with bundled SQLite (`rusqlite`) and pure-Rust image decoding (`image`), requiring no GTK/WebKit development headers.
- **Reboot-Proof Autostart** — Installs directly to `~/.local/bin/saveboard` alongside XDG autostart (`~/.config/autostart/saveboard.desktop`) and Hyprland `exec-once`.

---

## Requirements

| Requirement | Notes |
| --- | --- |
| `git`, `gcc` | Needed to clone and compile bundled SQLite |
| Rust (`cargo`) | Installed automatically via minimal `rustup` by `install.sh` if absent |
| `wl-clipboard` | Recommended on Wayland (`wl-paste` / `wl-copy`) |
| `xclip` | Optional fallback for X11 sessions |

Install system packages if needed:

```bash
# Fedora
sudo dnf install git gcc wl-clipboard

# Ubuntu / Debian
sudo apt install git build-essential wl-clipboard

# Arch Linux
sudo pacman -S git base-devel wl-clipboard
```

---

## Desktop Integration

### Hyprland

If you did not pass `--hyprland` to the installer, add the following to `~/.config/hypr/hyprland.conf` (or your modular `UserConfigs/` files):

```ini
# Start headless clipboard watcher on login
exec-once = $HOME/.local/bin/saveboard --daemon

# Toggle SaveBoard popup with Super + V
bindd = SUPER, V, SaveBoard clipboard manager, exec, $HOME/.local/bin/saveboard

# Floating Windows-style card rule (Hyprland 0.53+)
windowrule = match:title ^(SaveBoard)$, float on, center on, pin on, stay_focused on, size 360 450, border_size 0, no_shadow on
```

> **Note:** `stay_focused on` keeps keyboard focus locked to the popup when `input:follow_mouse = 1` is enabled in Hyprland, preventing accidental focus loss while moving the cursor toward the card.

### GNOME (Fedora Workstation / Ubuntu)

1. Open **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**.
2. Add a new shortcut bound to **`Super + V`** with command:
   ```text
   /home/<your-username>/.local/bin/saveboard
   ```
3. Autostart is already configured via `~/.config/autostart/saveboard.desktop`.

---

## Controls & Shortcuts

| Action | Input |
| --- | --- |
| Toggle popup open / closed | `Super + V` |
| Copy item and close popup | Click card or press `Enter` |
| Move selection up / down | `↑` / `↓` or `Ctrl + K` / `Ctrl + J` |
| Filter history | Type anywhere |
| Pin / Unpin item | Click the **Pin** icon on card hover |
| Delete single item | Click the **Trash** icon on card hover |
| Clear unpinned history | Click **Clear all** in the header |
| Clear search / Dismiss popup | `Esc` or click `×` |

---

## CLI Reference

```bash
saveboard             # Toggle the floating clipboard popup (also ensures daemon is running)
saveboard --daemon    # Run the headless background clipboard watcher
saveboard --quit      # Stop both the popup and background daemon cleanly
saveboard --help      # Print CLI usage
```

---

## Data Storage & Architecture

All clipboard data stays strictly local on your machine:

| Path | Purpose |
| --- | --- |
| `~/.local/bin/saveboard` | Installed standalone native binary |
| `~/.local/share/saveboard/saveboard.db` | SQLite WAL database (`clips`, `boards`, `settings`) |
| `~/.local/share/saveboard/images/` | Full-resolution captured clipboard images |
| `~/.local/share/saveboard/thumbs/` | Resized PNG thumbnails for fast popup rendering |
| `$XDG_RUNTIME_DIR/saveboard-daemon.sock` | Single-instance control socket for the daemon |
| `$XDG_RUNTIME_DIR/saveboard-ui.sock` | Instant toggle socket for the floating popup |

### Project Structure

```text
SaveBoard/
├── Cargo.toml                 # Rust crate manifest & release size optimizations
├── install.sh                 # One-line Linux installer / updater / uninstaller
├── scripts/
│   └── install-desktop.sh     # Installs binary, .desktop entry, and XDG autostart
└── src/
    ├── main.rs                # CLI entrypoint, socket toggle, and daemon bootstrap
    ├── watcher.rs             # Wayland (wl-paste/wl-copy) & X11 clipboard daemon
    ├── db.rs                  # SQLite WAL persistence, deduplication, and pruning
    ├── color.rs               # HEX / RGB(A) / HSL(A) color detection and parsing
    ├── ui.rs                  # Native egui/eframe floating popup interface
    ├── icons.rs               # Custom vector icon painter primitives
    └── paths.rs               # XDG data and runtime socket path helpers
```

---

## Building from Source

```bash
git clone https://github.com/Ravenclaw1698/SaveBoard.git
cd SaveBoard

# Run unit tests
cargo test

# Build optimized release binary
cargo build --release

# Install to ~/.local/bin/saveboard and configure desktop autostart
./scripts/install-desktop.sh

# Start the background daemon
~/.local/bin/saveboard --daemon &
```

---

## Roadmap

- Optional auto-paste after selection (`wtype` / `xdotool`)
- Prebuilt GitHub Release binaries (x86_64 & aarch64) for instant zero-compile installs
- Native RPM / COPR packaging for Fedora
