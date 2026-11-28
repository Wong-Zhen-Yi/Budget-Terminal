#!/bin/sh
set -eu
cd "$(dirname "$0")/../apps/gpui/trials/lean"
trial=$(mktemp -d)
trap 'rm -rf "$trial"' EXIT
lean_bin=$(lean --print-prefix)/bin
proof=$("$lean_bin/lean" -c "$trial/Candle.c" Candle.lean)
if [ "$proof" != "'candleInRange_iff' depends on axioms: [propext]" ]; then
  printf '%s\n' "$proof" >&2
  exit 1
fi
"$lean_bin/leanc" -c "$trial/Candle.c" -o "$trial/Candle.o"
"$lean_bin/leanc" -c runtime.c -o "$trial/runtime.o"
rustc --edition 2024 -C "linker=$lean_bin/leanc" \
  -C "link-arg=$trial/Candle.o" -C "link-arg=$trial/runtime.o" \
  probe.rs -o "$trial/probe"
"$trial/probe"
