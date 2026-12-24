#!/usr/bin/env sh
# Offline synthetic demo first. Add --online to also run the read-only Arc testnet probe.
# Nothing here signs a transaction or moves funds.
set -eu
cd "$(dirname "$0")"

NODE="${NODE:-node}"

"$NODE" scripts/demo.mjs

if [ "${1:-}" = "--online" ]; then
  echo "--- read-only Arc RPC probe ---" >&2
  "$NODE" scripts/probe.mjs
else
  echo "(offline demo only; pass --online to run the read-only Arc testnet probe)" >&2
fi
