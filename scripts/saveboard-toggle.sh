#!/usr/bin/env bash
set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "$SCRIPT_PATH")"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SOCK_PATH="${XDG_RUNTIME_DIR:-/tmp}/saveboard.sock"

# Use the native Electron ELF binary directly (no Node/Volta PATH needed at boot)
if [[ -x "$APP_DIR/node_modules/electron/dist/electron" ]]; then
  ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/electron"
else
  ELECTRON_BIN="$APP_DIR/node_modules/.bin/electron"
fi

send_socket_cmd() {
  local cmd="$1"
  /usr/bin/python3 - "$SOCK_PATH" "$cmd" <<'PY'
import socket, sys
sock_path, cmd = sys.argv[1], sys.argv[2]
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(0.4)
try:
    s.connect(sock_path)
    s.sendall((cmd + "\n").encode("utf-8"))
    s.recv(16)
    sys.exit(0)
except Exception:
    sys.exit(1)
finally:
    s.close()
PY
}

MODE="${1:-toggle}"

if [[ "$MODE" == "--daemon" ]]; then
  if [[ -S "$SOCK_PATH" ]] && send_socket_cmd "hide"; then
    exit 0
  fi
  setsid -f "$ELECTRON_BIN" "$APP_DIR" --ozone-platform-hint=auto --hidden >/dev/null 2>&1
  exit 0
fi

# Instant toggle via Unix socket if SaveBoard is already running
if [[ -S "$SOCK_PATH" ]] && send_socket_cmd "toggle"; then
  exit 0
fi

# Not running yet: launch directly
setsid -f "$ELECTRON_BIN" "$APP_DIR" --ozone-platform-hint=auto >/dev/null 2>&1
