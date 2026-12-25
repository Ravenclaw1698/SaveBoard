#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${SAVEBOARD_REPO_URL:-https://github.com/Ravenclaw1698/SaveBoard.git}"
BRANCH="${SAVEBOARD_BRANCH:-main}"
DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/saveboard"
BIN_DEST="$HOME/.local/bin/saveboard"
DESKTOP_FILE="$HOME/.local/share/applications/saveboard.desktop"
AUTOSTART_FILE="$HOME/.config/autostart/saveboard.desktop"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BOLD='\033[1m'
RESET='\033[0m'

info()  { printf "${BLUE}==>${RESET} %s\n" "$*"; }
ok()    { printf "${GREEN}✓${RESET} %s\n" "$*"; }
warn()  { printf "${YELLOW}!${RESET} %s\n" "$*"; }
err()   { printf "${RED}✗${RESET} %s\n" "$*" >&2; }

usage() {
  cat <<EOF
SaveBoard Linux Installer (Pure Rust)

Usage:
  curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- [options]

Options:
  --hyprland    Also add Super+V bind, floating windowrule, and exec-once to Hyprland config
  --uninstall   Remove SaveBoard binary, launcher, and autostart (keeps clipboard history)
  --purge       With --uninstall, also delete saved SQLite history and cached images
  -h, --help    Show this help message
EOF
}

ADD_HYPRLAND=false
UNINSTALL=false
PURGE=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --hyprland)  ADD_HYPRLAND=true; shift ;;
    --uninstall) UNINSTALL=true; shift ;;
    --purge)     PURGE=true; shift ;;
    -h|--help)   usage; exit 0 ;;
    *)           err "Unknown option: $1"; usage; exit 1 ;;
  esac
done

if [[ "$UNINSTALL" == true ]]; then
  info "Uninstalling SaveBoard..."
  if [[ -x "$BIN_DEST" ]]; then
    "$BIN_DEST" --quit >/dev/null 2>&1 || true
  fi
  rm -rf "$DATA_DIR/app"
  rm -f "$BIN_DEST" "$DESKTOP_FILE" "$AUTOSTART_FILE"
  if [[ "$PURGE" == true ]]; then
    rm -rf "$DATA_DIR"
    ok "Removed SaveBoard and purged all saved clipboard history ($DATA_DIR)."
  else
    ok "Removed SaveBoard (clipboard history preserved in $DATA_DIR/saveboard.db)."
  fi
  exit 0
fi

# Include user cargo bin in PATH if already installed
if [[ -d "$HOME/.cargo/bin" && ":$PATH:" != *":$HOME/.cargo/bin:"* ]]; then
  export PATH="$HOME/.cargo/bin:$PATH"
fi

info "Checking prerequisites..."
for cmd in git cc; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    err "Missing required tool: $cmd"
    if command -v dnf >/dev/null 2>&1; then
      echo "Install on Fedora:        sudo dnf install git gcc wl-clipboard"
    elif command -v apt-get >/dev/null 2>&1; then
      echo "Install on Ubuntu/Debian: sudo apt install git build-essential wl-clipboard"
    elif command -v pacman >/dev/null 2>&1; then
      echo "Install on Arch:          sudo pacman -S git base-devel wl-clipboard"
    fi
    exit 1
  fi
done

if ! command -v cargo >/dev/null 2>&1; then
  info "Rust toolchain not found — installing minimal rustup into ~/.cargo..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  export PATH="$HOME/.cargo/bin:$PATH"
fi

if [[ "${XDG_SESSION_TYPE:-}" == "wayland" || -n "${WAYLAND_DISPLAY:-}" ]]; then
  if ! command -v wl-paste >/dev/null 2>&1 || ! command -v wl-copy >/dev/null 2>&1; then
    warn "wl-clipboard (wl-paste/wl-copy) is not installed."
    warn "Install it for Wayland clipboard capture:"
    if command -v dnf >/dev/null 2>&1; then
      echo "    sudo dnf install wl-clipboard"
    elif command -v apt-get >/dev/null 2>&1; then
      echo "    sudo apt install wl-clipboard"
    elif command -v pacman >/dev/null 2>&1; then
      echo "    sudo pacman -S wl-clipboard"
    fi
  fi
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

info "Cloning SaveBoard ($BRANCH)..."
git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$TMP_DIR/SaveBoard"

info "Compiling optimized Rust release binary..."
cd "$TMP_DIR/SaveBoard"
cargo build --release

info "Installing native binary to $BIN_DEST..."
chmod +x scripts/install-desktop.sh
./scripts/install-desktop.sh

configure_hyprland() {
  local hypr_dir="$HOME/.config/hypr"
  if [[ ! -d "$hypr_dir" ]]; then
    warn "Hyprland config directory ($hypr_dir) not found; skipping Hyprland setup."
    return
  fi

  local keybinds_file="$hypr_dir/hyprland.conf"
  local rules_file="$hypr_dir/hyprland.conf"
  local startup_file="$hypr_dir/hyprland.conf"

  [[ -f "$hypr_dir/UserConfigs/UserKeybinds.conf" ]] && keybinds_file="$hypr_dir/UserConfigs/UserKeybinds.conf"
  [[ -f "$hypr_dir/UserConfigs/WindowRules.conf" ]] && rules_file="$hypr_dir/UserConfigs/WindowRules.conf"
  [[ -f "$hypr_dir/UserConfigs/Startup_Apps.conf" ]] && startup_file="$hypr_dir/UserConfigs/Startup_Apps.conf"

  if ! grep -Fq '.local/bin/saveboard --daemon' "$startup_file" 2>/dev/null; then
    printf '\n# Start SaveBoard clipboard manager in background\nexec-once = $HOME/.local/bin/saveboard --daemon\n' >> "$startup_file"
    ok "Added autostart to $startup_file"
  fi

  if ! grep -Fq 'SaveBoard clipboard manager' "$keybinds_file" 2>/dev/null; then
    printf '\n# SaveBoard clipboard manager\nbindd = SUPER, V, SaveBoard clipboard manager, exec, $HOME/.local/bin/saveboard\n' >> "$keybinds_file"
    ok "Added Super + V bind to $keybinds_file"
  fi

  if ! grep -Fq 'match:title ^(SaveBoard)$' "$rules_file" 2>/dev/null; then
    printf '\n# SaveBoard floating clipboard popup\nwindowrule = match:title ^(SaveBoard)$, float on, center on, pin on, stay_focused on, size 360 450, border_size 0, no_shadow on\n' >> "$rules_file"
    ok "Added floating window rule to $rules_file"
  fi

  if command -v hyprctl >/dev/null 2>&1 && [[ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]]; then
    hyprctl reload >/dev/null 2>&1 || true
    ok "Reloaded Hyprland configuration."
  fi
}

if [[ "$ADD_HYPRLAND" == true ]]; then
  configure_hyprland
fi

if [[ -n "${WAYLAND_DISPLAY:-}" || -n "${DISPLAY:-}" ]]; then
  info "Starting lightweight Rust background daemon..."
  setsid -f "$BIN_DEST" --daemon >/dev/null 2>&1
  ok "SaveBoard daemon is running!"
fi

echo ""
printf "${BOLD}${GREEN}SaveBoard installed successfully!${RESET}\n"
echo "  Binary:    $BIN_DEST"
echo "  Autostart: $AUTOSTART_FILE"

if [[ "$ADD_HYPRLAND" == false ]]; then
  echo ""
  echo "To bind Super + V:"
  if [[ -d "$HOME/.config/hypr" ]]; then
    echo "  Hyprland (auto): curl -fsSL https://raw.githubusercontent.com/Ravenclaw1698/SaveBoard/main/install.sh | bash -s -- --hyprland"
  else
    echo "  Bind Super + V in your desktop Settings → Keyboard Shortcuts to:"
    echo "    $BIN_DEST"
  fi
fi
