#!/usr/bin/env bash
# Run this in the MSYS2 UCRT64 terminal (NOT cmd). It copies uxplay.exe, every DLL
# it needs, and the GStreamer plugins into ./uxplay so the installer can bundle them.
#
#   cd /c/Users/lenovo/Desktop/nekairplay
#   bash scripts/prepare-uxplay.sh
set -euo pipefail

SRC=/ucrt64
DEST="$(pwd)/uxplay"

[ -f "$SRC/bin/uxplay.exe" ] || { echo "uxplay.exe not found in $SRC/bin. Build/install UxPlay first."; exit 1; }
[ -d "$SRC/lib/gstreamer-1.0" ] || { echo "GStreamer plugins not found in $SRC/lib/gstreamer-1.0"; exit 1; }

rm -rf "$DEST"
mkdir -p "$DEST/lib/gstreamer-1.0" "$DEST/libexec/gstreamer-1.0"

cp "$SRC/bin/uxplay.exe" "$DEST/"

# GStreamer plugins (skip the big UI toolkits UxPlay never uses)
for f in "$SRC"/lib/gstreamer-1.0/*.dll; do
  case "$(basename "$f")" in
    *qml*|*qt*|*gtk*) continue ;;
  esac
  cp "$f" "$DEST/lib/gstreamer-1.0/"
done

SCANNER="$SRC/libexec/gstreamer-1.0/gst-plugin-scanner.exe"
[ -f "$SCANNER" ] && cp "$SCANNER" "$DEST/libexec/gstreamer-1.0/"

# Copy every /ucrt64 DLL that uxplay, the scanner and each plugin depends on.
copy_deps() {
  ldd "$1" 2>/dev/null | awk '/=>/ {print $3}' | grep -i '^/ucrt64/' | while read -r dll; do
    [ -f "$DEST/$(basename "$dll")" ] || cp "$dll" "$DEST/"
  done
}
copy_deps "$DEST/uxplay.exe"
[ -f "$DEST/libexec/gstreamer-1.0/gst-plugin-scanner.exe" ] && copy_deps "$DEST/libexec/gstreamer-1.0/gst-plugin-scanner.exe"
for p in "$DEST"/lib/gstreamer-1.0/*.dll; do copy_deps "$p"; done

echo
echo "Done: $DEST"
du -sh "$DEST"
