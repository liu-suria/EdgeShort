#!/usr/bin/env bash
# From the project root after npm ci. Remote workers receive the git archive as a file.
set -euo pipefail
tmp=$(mktemp -d node_modules/edgeshort-bench.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
if [[ -f test/perf-base.tar ]]; then
  tar -xf test/perf-base.tar -C "$tmp"
else
  git archive f4d2fef29061349810059f416b62deca262b86b3 | tar -x -C "$tmp"
fi
script=$PWD/test/perf.mjs
for version in A control B; do
  echo "$version"
  dir=$tmp
  if [[ $version = B ]]; then dir=.; fi
  (cd "$dir"; node "$script" "$@") | tee "$tmp/$version.log"
  grep '^{"name"' "$tmp/$version.log" | sed 's/.*"digest":"\([^"]*\)".*/\1/' > "$tmp/$version.digest"
  cmp "$tmp/A.digest" "$tmp/$version.digest"
done
