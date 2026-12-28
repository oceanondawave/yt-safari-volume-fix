# YouTube Volume Fix

Safari Web Extension for macOS that fixes the YouTube volume slider repaint bug introduced in macOS / Safari 27.3.1, while keeping YouTube's exact slider design and providing a single instant On/Off toggle.

## How It Works

- Keeps YouTube's native `.ytp-volume-panel` / `.ytp-volume-slider` layout, hover expansion, and sizing (`52px` standard / `78px` fullscreen).
- Hides YouTube's `.ytp-volume-slider-handle` (which animates `left` alongside a negative-offset `::before` bar and `filter: drop-shadow(...)`, hitting a WebKit 27.3 repaint regression) and renders a pixel-identical mirror using GPU-composited `transform: translate3d(...)` and `scaleX(...)`.
- Runs in Manifest V3 `"world": "MAIN"` so YouTube's Trusted Types CSP never blocks it.
- Syncs bidirectionally with `<video>` (`volumechange`, keyboard shortcuts `↑`/`↓`/`M`, mute button, SPA navigation) and commits final volume via `player.setVolume(...)` on pointer release.

## Build & Install

```zsh
./build.sh
```

This compiles the native Swift host app + Safari Web Extension, signs them with your local Apple Development certificate, installs `/Applications/YouTube Volume Fix.app`, and registers the extension with LaunchServices / `pluginkit`.

Then enable **YouTube Volume Fix** in **Safari › Settings › Extensions** and reload YouTube.

## Disable or Uninstall

Once a future macOS / Safari update fixes the regression:

1. Toggle **Enable fix** to **Off** from the **YouTube Volume Fix** toolbar icon (instant, no reload required).
2. Or uncheck it in **Safari › Settings › Extensions**.
3. Or uninstall cleanly:

```zsh
./uninstall.sh
```

## Project Structure

- `extension/` — Manifest V3 Safari Web Extension (`manifest.json`, `page-fix.js`, `content.js`, `styles.css`, `popup.html`, `popup.js`, icons).
- `native/` — Minimal Swift/AppKit host app and Safari extension handler (`HostApp.swift`, `SafariWebExtensionHandler.swift`, entitlements).
- `build.sh` — Syntax check, compile, assemble, sign, verify, and register `/Applications/YouTube Volume Fix.app`.
- `uninstall.sh` — Quit app, unregister extension, and remove `/Applications/YouTube Volume Fix.app`.
