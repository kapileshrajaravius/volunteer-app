#!/usr/bin/env bash
# Builds the Xcode project for the VolunTrack iPhone app and opens it.
set -euo pipefail
cd "$(cd "$(dirname "$0")" && pwd)"

if ! xcode-select -p >/dev/null 2>&1 || ! command -v xcodebuild >/dev/null; then
  echo "✗ Xcode isn't installed. Get it free from the Mac App Store, open it once, then run this again."
  exit 1
fi
echo "✓ $(xcodebuild -version | head -1)"

if ! command -v xcodegen >/dev/null; then
  if ! command -v brew >/dev/null; then
    echo "✗ Homebrew is needed to install XcodeGen. Install it from https://brew.sh, then run this again."
    exit 1
  fi
  echo "▶ installing XcodeGen…"
  brew install xcodegen
fi

xcodegen generate
echo "✓ VolunTrack.xcodeproj created"
open VolunTrack.xcodeproj
