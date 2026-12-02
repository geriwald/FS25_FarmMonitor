#!/usr/bin/env bash
# Run every test suite of the repository: Lua (mod), Go (server), Python (tools), JS (dashboard).
# Usage, from anywhere: tests/run-all.sh
# Exits non-zero if any suite fails or a required tool is missing.
set -u
cd "$(dirname "$0")/.."

failed=()
run() { # name, command...
  local name=$1; shift
  local out
  if out=$("$@" 2>&1); then
    printf 'ok    %s\n' "$name"
  else
    printf 'FAIL  %s\n%s\n' "$name" "$out" | sed 's/^/      /;1s/^      //'
    failed+=("$name")
  fi
}

for tool in lua5.1 go node python3; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool"; exit 2; }
done

for t in tests/lua/*.lua; do
  [ -e "$t" ] && run "lua  $(basename "$t")" lua5.1 "$t"
done
run "lua  FarmMonitor.lua syntax" lua5.1 -e "assert(loadfile('FS25_FarmMonitor/FarmMonitor.lua'))"

run "go   vet" bash -c "cd Server && go vet ./..."
run "go   test" bash -c "cd Server && go test -count=1 ./..."

run "py   ad_campaign" python3 -m unittest discover -s tools/ad_campaign/tests

for t in tests/js/*.test.js; do
  [ -e "$t" ] && run "js   $(basename "$t")" node --test "$t"
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "${#failed[@]} suite(s) failed: ${failed[*]}"
  exit 1
fi
echo "all suites passed"
