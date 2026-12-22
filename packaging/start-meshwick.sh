#!/bin/sh
# Start the packaged Meshwick server from an unpacked release archive.
set -eu
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Meshwick needs Node.js 22 or newer. Install it from https://nodejs.org/ and run this again."
  exit 1
fi
exec node ./start.mjs
