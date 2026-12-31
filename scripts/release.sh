#!/bin/sh
# Copies the game to r/<n>/ so each release has addresses no phone has cached
# (GitHub Pages lets browsers keep files for 10 minutes, and in-app browsers keep them longer).
# Usage: scripts/release.sh 3     Old releases are removed, so old links stop working instead of going stale.
set -e
n=$1; [ -n "$n" ] || { echo "usage: scripts/release.sh <number>"; exit 1; }
cd "$(dirname "$0")/.."
npm test >/dev/null || { echo "tests fail, not releasing"; exit 1; }
rm -rf r; mkdir -p "r/$n"
cp -R index.html selftest.html src data vendor "r/$n/"
echo "r/$n ready"
