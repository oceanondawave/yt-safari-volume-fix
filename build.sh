#!/bin/zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
NATIVE_DIR="$ROOT_DIR/native"
EXT_SRC_DIR="$ROOT_DIR/extension"
APP_NAME="YouTube Volume Fix"
APP_PATH="/Applications/${APP_NAME}.app"
EXT_NAME="YouTube Volume Fix Extension"
EXT_PATH="${APP_PATH}/Contents/PlugIns/${EXT_NAME}.appex"
HOST_BUNDLE_ID="local.minhocean.ytvolumefix"
EXT_BUNDLE_ID="local.minhocean.ytvolumefix.Extension"
SIGN_ID="C9F63CB7B8E0B70212506A66969010677469D7FF"

echo "==> Checking JS syntax"
node --check "$EXT_SRC_DIR/page-fix.js"
node --check "$EXT_SRC_DIR/content.js"
node --check "$EXT_SRC_DIR/popup.js"

echo "==> Stopping existing app if running"
osascript -e 'tell application "YouTube Volume Fix" to quit' >/dev/null 2>&1 || true

echo "==> Preparing app bundle at $APP_PATH"
rm -rf "$APP_PATH"
mkdir -p "$APP_PATH/Contents/MacOS"
mkdir -p "$APP_PATH/Contents/Resources"
mkdir -p "$EXT_PATH/Contents/MacOS"
mkdir -p "$EXT_PATH/Contents/Resources"

echo "==> Generating AppIcon.icns"
ICONSET_DIR="$ROOT_DIR/.build/AppIcon.iconset"
rm -rf "$ICONSET_DIR"
mkdir -p "$ICONSET_DIR"
cp "$EXT_SRC_DIR/images/icon-256.png" "$ICONSET_DIR/icon_128x128@2x.png"
cp "$EXT_SRC_DIR/images/icon-128.png" "$ICONSET_DIR/icon_128x128.png"
cp "$EXT_SRC_DIR/images/icon-256.png" "$ICONSET_DIR/icon_256x256.png"
sips -z 16 16 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_16x16.png" >/dev/null
sips -z 32 32 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_16x16@2x.png" >/dev/null
sips -z 32 32 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_32x32.png" >/dev/null
sips -z 64 64 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_32x32@2x.png" >/dev/null
sips -z 512 512 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
sips -z 512 512 "$EXT_SRC_DIR/images/icon-256.png" --out "$ICONSET_DIR/icon_512x512.png" >/dev/null
iconutil -c icns "$ICONSET_DIR" -o "$APP_PATH/Contents/Resources/AppIcon.icns" || true

echo "==> Compiling host app"
swiftc \
  -O \
  -framework Cocoa \
  -framework SafariServices \
  "$NATIVE_DIR/HostApp.swift" \
  -o "$APP_PATH/Contents/MacOS/$APP_NAME"

echo "==> Compiling Safari Web Extension"
swiftc \
  -O \
  -parse-as-library \
  -application-extension \
  -module-name YouTubeVolumeFixExtension \
  -framework Foundation \
  -framework SafariServices \
  -Xlinker -e -Xlinker _NSExtensionMain \
  "$NATIVE_DIR/SafariWebExtensionHandler.swift" \
  -o "$EXT_PATH/Contents/MacOS/$EXT_NAME"

echo "==> Writing Info.plist files"
cat > "$APP_PATH/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleExecutable</key>
  <string>${APP_NAME}</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>${HOST_BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${APP_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

cat > "$EXT_PATH/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>${APP_NAME}</string>
  <key>CFBundleExecutable</key>
  <string>${EXT_NAME}</string>
  <key>CFBundleIdentifier</key>
  <string>${EXT_BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${EXT_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>XPC!</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.Safari.web-extension</string>
    <key>NSExtensionPrincipalClass</key>
    <string>SafariWebExtensionHandler</string>
  </dict>
</dict>
</plist>
PLIST

echo "==> Copying web extension resources"
cp -R "$EXT_SRC_DIR"/* "$EXT_PATH/Contents/Resources/"

echo "==> Signing extension and host app"
codesign --force --sign "$SIGN_ID" --entitlements "$NATIVE_DIR/ext.entitlements" --timestamp=none "$EXT_PATH"
codesign --force --sign "$SIGN_ID" --entitlements "$NATIVE_DIR/app.entitlements" --timestamp=none "$APP_PATH"

echo "==> Verifying signature"
codesign --verify --deep --strict "$APP_PATH"

echo "==> Registering with LaunchServices / pluginkit"
LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [ -x "$LSREG" ]; then
  "$LSREG" -f "$APP_PATH"
fi
pluginkit -a "$EXT_PATH" || true

echo "==> Done: $APP_PATH"
