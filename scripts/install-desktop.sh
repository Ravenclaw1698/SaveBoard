#!/usr/bin/env bash
set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"
SRC_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

TARGET_DIR="${CARGO_TARGET_DIR:-$SRC_DIR/target}"
BIN_SRC="$TARGET_DIR/release/saveboard"
BIN_DEST="$HOME/.local/bin/saveboard"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/saveboard"
ICON_PATH="$DATA_DIR/saveboard-icon-128.png"

if [[ ! -x "$BIN_SRC" ]]; then
  echo "Release binary not found at $BIN_SRC — building with cargo..."
  (cd "$SRC_DIR" && cargo build --release)
fi

mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications" "$HOME/.config/autostart" "$DATA_DIR"

# Stop old Rust or legacy Electron daemon before replacing binary
if [[ -x "$BIN_DEST" ]]; then
  "$BIN_DEST" --quit >/dev/null 2>&1 || true
fi
if [[ -S "${XDG_RUNTIME_DIR:-/tmp}/saveboard.sock" ]]; then
  python3 - "${XDG_RUNTIME_DIR:-/tmp}/saveboard.sock" <<'PY' >/dev/null 2>&1 || true
import socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(1)
try:
    s.connect(sys.argv[1])
    s.sendall(b"quit\n")
    s.recv(16)
finally:
    s.close()
PY
fi
sleep 0.3

# Remove legacy Electron runtime (~276 MB) if present
rm -rf "$DATA_DIR/app"

# Install single native Rust binary directly to ~/.local/bin/saveboard
rm -f "$BIN_DEST"
install -m 0755 "$BIN_SRC" "$BIN_DEST"

# Desktop app launcher
cat > "$HOME/.local/share/applications/saveboard.desktop" <<EOF
[Desktop Entry]
Name=SaveBoard
Comment=Lightweight Rust Floating Clipboard History
Exec=$BIN_DEST
Icon=$ICON_PATH
Terminal=false
Type=Application
Categories=Utility;
Keywords=clipboard;paste;history;
StartupWMClass=saveboard
EOF

# XDG Autostart (covers GNOME / KDE / XFCE on reboot)
cat > "$HOME/.config/autostart/saveboard.desktop" <<EOF
[Desktop Entry]
Name=SaveBoard Daemon
Comment=Start SaveBoard clipboard watcher silently on login
Exec=$BIN_DEST --daemon
Icon=$ICON_PATH
Terminal=false
Type=Application
X-GNOME-Autostart-enabled=true
NoDisplay=true
EOF

echo "Installed native Rust binary: $BIN_DEST ($(du -h "$BIN_DEST" | cut -f1))"
echo "Installed desktop launcher:   $HOME/.local/share/applications/saveboard.desktop"
echo "Installed autostart entry:    $HOME/.config/autostart/saveboard.desktop"
