# SaveBoard

A super-lightweight, **pure Rust** **Windows `Win + V` style** floating clipboard history popup for **Linux** (Fedora / Wayland / Hyprland / GNOME / X11).

- **Single native binary** (zero Electron, zero Node.js, zero system GTK `-devel` headers needed)
- **~2–4 MB idle RAM** — headless Rust background watcher (`saveboard --daemon`), on-demand native GPU popup that exits cleanly after you click an item
- **Instant `Super + V` popup (`360×450`)** — single-click any item (or press `Enter`) to copy it back and close immediately

## One-Line Install (Linux)

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash
```

**On Hyprland** (automatically adds `Super + V` keybind, floating card rule, and login autostart):

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- --hyprland
```

**Uninstall** (keeps your SQLite history unless `--purge` is added):

```bash
curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- --uninstall
```

## Features

- **Windows `Win + V` Simplicity**: Compact floating card with **Clipboard**, **Clear all**, slim instant search, and clickable cards.
- **Text, Links, Color Swatches & Screenshots**: Captures text, URLs, `#hex` / `rgb()` / `hsl()` colors (with live color swatches), code snippets, and screenshots/images (with thumbnails).
- **Pin & Delete**: Hover any card to pin favorites (kept across **Clear all**) or delete individual entries.
- **Native Wayland Engine**: Uses `wl-paste --watch` and `wl-copy` so clipboard capture runs silently in the background and copied items stay pasteable after closing the popup. Automatically skips sensitive password-manager hints (`CLIPBOARD_STATE=sensitive` and `x-kde-passwordManagerHint`), with `xclip` fallback on X11.
- **Bundled SQLite Storage**: Persists history in `~/.local/share/saveboard/saveboard.db` (WAL mode) with automatic thumbnail/image cleanup.
- **Always-On After Reboot**: Installs directly to `~/.local/bin/saveboard` with Hyprland `exec-once` and XDG autostart (`~/.config/autostart/saveboard.desktop`).

## Requirements

- `git`, `gcc` (C compiler), and Rust (`install.sh` installs minimal `rustup` automatically if missing)
- `wl-clipboard` on Wayland (`sudo dnf install wl-clipboard` on Fedora, `sudo apt install wl-clipboard` on Ubuntu/Debian, `sudo pacman -S wl-clipboard` on Arch)

## Manual Build & Install

```bash
git clone https://github.com/Ravenclaw1698/SaveBoard.git
cd SaveBoard
cargo build --release
./scripts/install-desktop.sh
~/.local/bin/saveboard --daemon &
```

## Manual Shortcut Setup (`Super + V`)

### Hyprland

Add to `~/.config/hypr/hyprland.conf` (or `~/.config/hypr/UserConfigs/`):

```ini
# Autostart silently on login
exec-once = $HOME/.local/bin/saveboard --daemon

# Toggle popup with Super + V
bindd = SUPER, V, SaveBoard clipboard manager, exec, $HOME/.local/bin/saveboard

# Floating Windows-style card rule (Hyprland 0.53+)
windowrule = match:title ^(SaveBoard)$, float on, center on, pin on, stay_focused on, size 360 450, border_size 0, no_shadow on
```

### GNOME (Fedora Workstation)

Open **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts** and bind **`Super + V`** to:

```text
/home/<your-user>/.local/bin/saveboard
```

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| Click / `Enter` | Copy item and close popup |
| `↑` / `↓` or `Ctrl+K` / `Ctrl+J` | Move selection |
| Type anywhere | Filter history |
| `Esc` | Clear search / Close popup |

## CLI Usage

```bash
saveboard             # Toggle floating clipboard popup
saveboard --daemon    # Run lightweight headless clipboard watcher
saveboard --quit      # Stop popup and background daemon
```
