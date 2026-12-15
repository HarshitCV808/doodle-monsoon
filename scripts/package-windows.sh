#!/bin/sh
# Build a one-folder Windows download: the built game + the OpenVINO server.
# Unzip, double-click server/start-openvino.bat: it installs OpenVINO once, then opens the game at http://127.0.0.1:8765/doodle-monsoon/
set -e
cd "$(dirname "$0")/.."
npm run build
OUT=doodle-monsoon-windows
TMP=$(mktemp -d)
mkdir -p "$TMP/$OUT/server"
cp -R dist "$TMP/$OUT/dist"
cp server/app.py server/requirements.txt server/start-openvino.bat server/build-exe.bat "$TMP/$OUT/server/"
cp docs/windows-test.md "$TMP/$OUT/README-windows-test.md"
rm -f "$OUT.zip"
(cd "$TMP" && zip -qr - "$OUT") > "$OUT.zip"
rm -rf "$TMP"
echo "Wrote $OUT.zip ($(du -h "$OUT.zip" | cut -f1))"
