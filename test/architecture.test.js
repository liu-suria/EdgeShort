import assert from "node:assert/strict";
import { pbkdf2Sync } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { posix } from "node:path";
import test from "node:test";
import { derive } from "../cloud-functions/_password.js";

const root = new URL("../", import.meta.url);

const functions = [];
for (const dir of ["edge-functions", "cloud-functions"]) {
  for (const file of await readdir(new URL(dir, root), { recursive: true })) {
    if (/\.m?js$/.test(file)) functions.push(dir + "/" + file);
  }
}

const admin = (await readdir(new URL("admin", root))).filter(file => file.endsWith(".js") && file !== "qrcode.min.js").map(file => "admin/" + file);

test("Makers handler markers only occur as names of exported handlers", async () => {
  // Makers scans bundled text without checking the start of the identifier.
  for (const file of [...functions, ...admin, "link-query.js"]) {
    const url = new URL(file, root);
    const names = (await readFile(url, "utf8")).match(/[\w$]*onRequest[\w$]*/g);
    if (!names) continue;
    const handlers = await import(url);
    for (const name of new Set(names)) {
      assert.match(name, /^onRequest(?:Get|Post|Put|Patch|Delete|Head|Options)?$/, file + ": " + name);
      assert.equal(typeof handlers[name], "function", file + " must export " + name);
    }
  }
});

test("runtime imports form a DAG, with password work confined to Cloud", async () => {
  const graph = new Map();
  const files = ["middleware.js", "link-query.js", ...admin, ...functions];
  for (const file of files) {
    const source = await readFile(new URL(file, root), "utf8");
    const cloud = file.startsWith("cloud-functions/");
    if (!cloud) assert.doesNotMatch(source, /PBKDF2|deriveBits/, file);
    if (file !== "edge-functions/_blob.js") assert.doesNotMatch(source, /onlyIfNew|PRECONDITION_FAILED/, file);
    const dependencies = [];
    // Runtime files use static ESM only. Include side-effect imports and re-exports.
    assert.doesNotMatch(source, /\bimport\s*\(/, file);
    for (const [, specifier] of source.matchAll(/(?:\bfrom|^\s*import)\s*["']([^"']+)["']/gm)) {
      if (specifier === "@edgeone/pages-blob") {
        assert.equal(file, "edge-functions/_store.js");
        continue;
      }
      assert.ok(specifier.startsWith("."), file + " imports " + specifier);
      const target = posix.join(posix.dirname(file), specifier);
      assert.ok(files.includes(target), file + " imports outside runtime: " + target);
      if (file === "link-query.js") assert.fail("Shared query rules must be self-contained");
      if (admin.includes(file)) assert.ok(admin.includes(target) || target === "link-query.js", file + " imports " + target);
      else if (!cloud) assert.ok(target.startsWith("edge-functions/") || target === "link-query.js", file + " imports " + target);
      dependencies.push(target);
    }
    graph.set(file, dependencies);
  }
  const done = new Set();
  function visit(file, path) {
    if (done.has(file)) return;
    assert.ok(!path.includes(file), [...path, file].join(" -> "));
    for (const dependency of graph.get(file)) visit(dependency, [...path, file]);
    done.add(file);
  }
  for (const file of files) visit(file, []);
  const reached = new Set();
  (function reach(file) { if (!reached.has(file)) { reached.add(file); graph.get(file).forEach(reach); } })("admin/app.js");
  for (const file of admin) assert.ok(reached.has(file), file + " is never loaded");
});

test("every admin module is versioned, preloaded and cached together", async () => {
  const html = await readFile(new URL("admin/index.html", root), "utf8");
  const { headers } = JSON.parse(await readFile(new URL("edgeone.json", root), "utf8"));
  const { imports } = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]);
  const entry = html.match(/<script type="module" src="(\/admin\/app\.js\?v=([\w-]+))">/);
  const preloads = Array.from(html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g), match => match[1]);
  // Import maps must precede module requests, or the unversioned URL is fetched too.
  assert.ok(html.indexOf("importmap") < html.indexOf("modulepreload"));
  assert.ok(html.includes(`/admin/style.css?v=${entry[2]}"`));
  const modules = [...admin, "link-query.js"].map(file => "/" + file);
  for (const path of [...modules, "/admin/style.css", "/admin/qrcode.min.js"]) {
    const rule = headers.find(item => item.source === path);
    assert.deepEqual(rule?.headers, [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }], path);
  }
  for (const path of modules) {
    const url = path + "?v=" + entry[2];
    if (path !== "/admin/app.js") assert.equal(imports[path], url, path);
    assert.ok(preloads.includes(url), path + " is not preloaded");
  }
  assert.equal(preloads.length, modules.length);
  assert.equal(Object.keys(imports).length, modules.length - 1);
});

test("stored password digests interoperate with PBKDF2-SHA256 at 600,000 rounds", async () => {
  const password = "fixture-口令";
  const salt = "test-salt";
  const expected = pbkdf2Sync(password, salt, 600_000, 32, "sha256").toString("base64url");
  assert.equal(await derive(password, salt), expected);
});
