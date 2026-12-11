#!/bin/sh
# Builds "AeroCam Mini.app" next to this script and registers its aerocam-mini:// link with macOS,
# so the Mini window button in AeroCam can open it.
set -e
cd "$(dirname "$0")"
APP="AeroCam Mini.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp Info.plist "$APP/Contents/Info.plist"
swiftc -O AeroCamMini.swift -o "$APP/Contents/MacOS/AeroCamMini"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$PWD/$APP"
echo "built $PWD/$APP"
