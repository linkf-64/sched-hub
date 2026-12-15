#!/usr/bin/env sh
# Add a "Sched Hub" entry to the Linux app menu for a source checkout.
# Run from anywhere: sh scripts/install-desktop.sh
set -eu
APPDIR=$(cd "$(dirname "$0")/.." && pwd)
ELECTRON="$APPDIR/node_modules/electron/dist/electron"
if [ ! -x "$ELECTRON" ]; then
  echo "Electron not found. Run 'npm install' in $APPDIR first." >&2
  exit 1
fi
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$DEST"
sed -e "s|@APPDIR@|$APPDIR|g" -e "s|@ELECTRON@|$ELECTRON|g" \
  "$APPDIR/packaging/sched-hub.desktop.in" > "$DEST/sched-hub.desktop"
chmod +x "$DEST/sched-hub.desktop"
echo "Installed $DEST/sched-hub.desktop"
