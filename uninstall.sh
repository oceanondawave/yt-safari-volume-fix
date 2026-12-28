#!/bin/zsh
set -euo pipefail

APP_PATH="/Applications/YouTube Volume Fix.app"
EXT_PATH="${APP_PATH}/Contents/PlugIns/YouTube Volume Fix Extension.appex"

echo "==> Quitting YouTube Volume Fix if running"
osascript -e 'tell application "YouTube Volume Fix" to quit' >/dev/null 2>&1 || true

if [ -d "$EXT_PATH" ]; then
  echo "==> Unregistering Safari extension"
  pluginkit -r "$EXT_PATH" >/dev/null 2>&1 || true
fi

if [ -d "$APP_PATH" ]; then
  echo "==> Removing $APP_PATH"
  rm -rf "$APP_PATH"
fi

echo "==> Refreshing pluginkit cache"
pluginkit -m -p com.apple.Safari.web-extension >/dev/null 2>&1 || true

echo "==> Uninstalled cleanly."
