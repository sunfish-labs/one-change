#!/bin/sh
# Copies the game to r/<n>/ so each release has addresses no phone has cached
# (GitHub Pages lets browsers keep files for 10 minutes, and in-app browsers keep them longer).
# Usage: scripts/release.sh 3 [folder]     Older releases are left alone: links already handed out keep the build they had.
set -e
n=$1; [ -n "$n" ] || { echo "usage: scripts/release.sh <number>"; exit 1; }
cd "$(dirname "$0")/.."
npm test >/dev/null || { echo "tests fail, not releasing"; exit 1; }
d=${2:-r}   # a second argument publishes under another folder and leaves r/ alone (the graphics build: look)
rm -rf "$d/$n"; mkdir -p "$d/$n"
cp -R index.html selftest.html src data vendor "$d/$n/"
echo "$d/$n ready"
