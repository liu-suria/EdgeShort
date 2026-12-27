#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp"/{before,after}
if [[ -f test/perf-base.tar ]]; then
  tar -xf test/perf-base.tar -C "$tmp/before"
else
  git archive f4d2fef29061349810059f416b62deca262b86b3 | tar -x -C "$tmp/before"
fi
tar --exclude=.git --exclude=.edgeone --exclude=node_modules --exclude=perf-base.tar --exclude=.env -cf - . | tar -x -C "$tmp/after"
for dir in "$tmp"/{before,after}; do
  mkdir "$dir/node_modules"
  cp -R node_modules/@edgeone "$dir/node_modules/"
done
for round in 1 2 3 4 5; do
echo "Round $round"
for dir in "$tmp"/{before,after}; do
  (cd "$dir"; rm -rf .edgeone; edgeone makers build)
done
node --input-type=module - "$tmp" <<'JS'
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import assert from "node:assert/strict";
function routes(folder) {
  const base = process.argv[2] + "/" + folder + "/.edgeone/edge-functions/";
  const config = JSON.parse(readFileSync(base + "config.json"));
  const source = readFileSync(base + "index.js", "utf8");
  const matches = source.split("\n").map(line => line.trim()).filter(line => line.startsWith("if(!matchedFunc &&"));
  const methods = source.match(/pagesFunctionResponse = onRequest\w*;/g) || [];
  console.log(folder, "routes", config.routes.length, "conditions", matches.length, "handlers", methods.length,
    "raw", Buffer.byteLength(source), "gzip", gzipSync(source).length);
  assert.ok(matches.length && methods.length && config.routes.length);
  assert.doesNotMatch(source, /pagesFunctionResponse = onRequest;/);
  return [config.routes, matches, methods];
}
assert.deepEqual(routes("before"), routes("after"));
JS
done
