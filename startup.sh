#!/bin/sh
# Start the dev server in the background unless one is already answering.
set -eu
cd "$(dirname "$0")"
if curl -sf -o /dev/null --max-time 2 http://127.0.0.1:8080/; then
  exit 0
fi
npm run dev >>/tmp/meshwick-dev.log 2>&1 &
