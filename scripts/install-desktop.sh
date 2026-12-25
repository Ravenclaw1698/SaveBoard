#!/usr/bin/env bash
set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"
SRC_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/saveboard"
INSTALL_DIR="$DATA_DIR/app"
TOGGLE_SCRIPT="$INSTALL_DIR/scripts/saveboard-toggle.sh"
ICON_PATH="$DATA_DIR/saveboard-icon-128.png"

# Ensure latest production build exists
if [[ ! -f "$SRC_DIR/dist-electron/main.cjs" || ! -f "$SRC_DIR/dist/index.html" ]]; then
  (cd "$SRC_DIR" && npm run build)
fi

# Install standalone runtime onto /home (always mounted at boot, independent of external drives)
mkdir -p "$INSTALL_DIR/scripts" "$INSTALL_DIR/node_modules" "$HOME/.local/bin" "$HOME/.local/share/applications" "$HOME/.config/autostart"

rm -rf "$INSTALL_DIR/dist" "$INSTALL_DIR/dist-electron"
cp -a "$SRC_DIR/dist" "$INSTALL_DIR/dist"
cp -a "$SRC_DIR/dist-electron" "$INSTALL_DIR/dist-electron"
cp -a "$SRC_DIR/package.json" "$INSTALL_DIR/package.json"
cp -a "$SRC_DIR/scripts/saveboard-toggle.sh" "$TOGGLE_SCRIPT"
chmod +x "$TOGGLE_SCRIPT"

# Copy native Electron runtime if missing or outdated
if [[ ! -x "$INSTALL_DIR/node_modules/electron/dist/electron" ]]; then
  rm -rf "$INSTALL_DIR/node_modules/electron"
  cp -a "$SRC_DIR/node_modules/electron" "$INSTALL_DIR/node_modules/electron"
fi

# Symlink ~/.local/bin/saveboard to the permanent /home runtime
ln -sf "$TOGGLE_SCRIPT" "$HOME/.local/bin/saveboard"

# Desktop app launcher
cat > "$HOME/.local/share/applications/saveboard.desktop" <<EOF
[Desktop Entry]
Name=SaveBoard
Comment=Windows-style Floating Clipboard History
Exec=$HOME/.local/bin/saveboard
Icon=$ICON_PATH
Terminal=false
Type=Application
Categories=Utility;
Keywords=clipboard;paste;history;
StartupWMClass=saveboard
EOF

# XDG Autostart (covers GNOME / KDE / other desktops on reboot)
cat > "$HOME/.config/autostart/saveboard.desktop" <<EOF
[Desktop Entry]
Name=SaveBoard Daemon
Comment=Start SaveBoard clipboard manager silently on login
Exec=$HOME/.local/bin/saveboard --daemon
Icon=$ICON_PATH
Terminal=false
Type=Application
X-GNOME-Autostart-enabled=true
NoDisplay=true
EOF

echo "Installed standalone runtime: $INSTALL_DIR"
echo "Installed CLI command:        $HOME/.local/bin/saveboard"
echo "Installed autostart entry:    $HOME/.config/autostart/saveboard.desktop"
