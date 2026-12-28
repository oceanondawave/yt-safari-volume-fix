# YouTube Volume Fix

Safari Web Extension for macOS that fixes the YouTube volume slider repaint bug introduced in **macOS / Safari 27.3**, while keeping YouTube's exact slider design.

Also includes an optional **Safari lag & scroll fix** toggle in the popup.

## How It Works

- Keeps YouTube's native `.ytp-volume-panel` / `.ytp-volume-slider` layout, hover expansion, and sizing (`52px` standard / `78px` fullscreen).
- Hides YouTube's `.ytp-volume-slider-handle` (which animates `left` with a negative-offset `::before` bar and `filter: drop-shadow(...)`, hitting a WebKit 27.3 repaint regression) and renders a pixel-identical mirror using GPU-composited `transform: translate3d(...)` and `scaleX(...)`.
- Runs in Manifest V3 `"world": "MAIN"` so YouTube's Trusted Types CSP never blocks it.
- Syncs bidirectionally with `<video>` (`volumechange`, `↑`/`↓`/`M`, mute button, SPA navigation) and commits final volume via `player.setVolume(...)` on pointer release.
- Instant On/Off toggles in the Safari toolbar popup (no reload required for the volume fix).

## Install (Build Locally — Free)

### Requirements

- **macOS 13+** with **Safari**
- **Xcode Command Line Tools** (`swiftc`):
  ```zsh
  xcode-select --install
  ```
- *(Optional)* A free **Apple Development** certificate (signed in via Xcode › Settings › Accounts) so Safari keeps the extension enabled across restarts without needing Developer mode.

### Steps

```zsh
git clone https://github.com/oceanondawave/yt-safari-volume-fix.git
cd yt-safari-volume-fix
./build.sh
```

`./build.sh` compiles the native Swift host app + Safari Web Extension, signs them automatically (`Developer ID Application` → `Apple Development` → ad-hoc `-` fallback), installs `/Applications/YouTube Volume Fix.app`, and registers it with LaunchServices / `pluginkit`.

### Enable in Safari

- **If built with an Apple Development / Developer ID certificate:**
  Open **Safari › Settings › Extensions**, check **YouTube Volume Fix**, allow access on `youtube.com`, and reload YouTube.
- **If built with ad-hoc signing (`-`, no Apple certificate):**
  1. Enable **Safari › Settings › Advanced › Show features for web developers**.
  2. Check **Develop › Allow Unsigned Extensions** *(Safari resets this after quitting Safari)*.
  3. Enable **YouTube Volume Fix** in **Safari › Settings › Extensions**, allow access on `youtube.com`, and reload YouTube.

## Disable or Uninstall

Once a future macOS / Safari update fixes the regression:

1. Toggle it **Off** from the **YouTube Volume Fix** toolbar icon.
2. Or uncheck it in **Safari › Settings › Extensions**.
3. Or uninstall cleanly:

```zsh
./uninstall.sh
```

## Star

If this fixed your YouTube volume slider on Safari, please give it a **★ Star** on [GitHub](https://github.com/oceanondawave/yt-safari-volume-fix)!
