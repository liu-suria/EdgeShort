import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { makeCode } from "../edge-functions/_link-model.js";
import { COOKIE_NAME, createSession, sessionIdentity } from "../edge-functions/_session.js";
import { onRequestGet as redirect } from "../edge-functions/[code].js";
import { onRequestPatch as edit } from "../edge-functions/api/links/[code].js";
import { invalidate, lookupLink, lookupRoot, resetRedirectState } from "../edge-functions/_redirect.js";
import { recordVisit } from "../edge-functions/_visit-shards.js";
import { setStoreFactory, withVisitCount, withVisitCounts } from "../edge-functions/_storage.js";
import { listLinks } from "../edge-functions/_link-page.js";
import { MemoryStore } from "./memory-store.js";

test("short codes accept four complete copies of the alphabet and redraw all excess bytes", t => {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let byte, draws;
  t.mock.method(crypto, "getRandomValues", bytes => bytes.fill(draws++ ? 1 : byte));
  for (byte = 0; byte < 256; byte++) {
    draws = 0;
    const code = makeCode();
    assert.equal(code, alphabet[byte < 228 ? byte % 57 : 1].repeat(7), "byte " + byte);
    assert.equal(draws, byte < 228 ? 1 : 2);
  }
});

test("resolved signing keys are reused, rotate with the secret and only match whole cookie names", async t => {
  const imports = t.mock.method(crypto.subtle, "importKey");
  const token = await createSession("first", "member", 9);
  await Promise.all([createSession("first"), createSession("first")]);
  const check = (cookie, secret = "first") => sessionIdentity(new Request("https://vyu.cc", { headers: { cookie } }), secret);
  const pair = COOKIE_NAME + "=" + token;
  for (const value of ["prefix" + pair, "other=" + pair, COOKIE_NAME + "x=" + token, pair + "; " + COOKIE_NAME + "=broken"]) {
    assert.equal(await check(value), null);
  }
  assert.deepEqual(await check("bad; other=a=b; " + COOKIE_NAME + " = " + token + " ; extra=x"), { username: "member", version: 9 });
  assert.equal(imports.mock.callCount(), 1);
  assert.equal(await check(pair, "second"), null);
  assert.deepEqual(await check(pair), { username: "member", version: 9 });
  assert.equal(imports.mock.callCount(), 3);
});

test("redirect, root and visit writer caches retain recently used entries at capacity", async t => {
  resetRedirectState();
  t.after(resetRedirectState);
  const store = new MemoryStore();
  const hit = async code => {
    const root = await lookupRoot(store, code, "https://vyu.cc");
    const { link } = await lookupLink(store, code, "https://vyu.cc", undefined, root);
    await recordVisit(store, link);
  };
  for (let i = 0; i <= 500; i++) {
    const code = "r" + i;
    await store.setJSON("links/" + code + ".json", { code, id: code, url: "https://example.org" });
    if (i === 500) await hit("r0");
    await hit(code);
  }
  store.reads = 0;
  await hit("r0");
  assert.equal(store.reads, 0);
  assert.equal((await store.list({ prefix: "visit-shards/r0/" })).blobs.length, 1);
  await hit("r1");
  assert.equal(store.reads, 1);
  assert.equal((await store.list({ prefix: "visit-shards/r1/" })).blobs.length, 2);
});

test("resolved cache handles are shared by name, transient failures retry and reset/provider changes reopen", async t => {
  const previous = globalThis.caches;
  t.after(() => { globalThis.caches = previous; resetRedirectState(); });
  let opens = 0;
  const open = async () => {
    if (++opens === 1) throw Error("transient");
    return { match: () => null };
  };
  globalThis.caches = { open };
  const store = new MemoryStore();
  const miss = () => lookupRoot(store, "absent", "https://vyu.cc");
  await miss();
  await miss();
  await Promise.all([miss(), miss()]);
  await lookupLink(store, "absent", "https://vyu.cc");
  assert.equal(opens, 3);
  globalThis.caches = { open };
  await miss();
  resetRedirectState();
  await miss();
  assert.equal(opens, 5);
});

test("a single page skips cursor hashing and subsequent pages share the query hash", async t => {
  const digest = t.mock.method(crypto.subtle, "digest");
  const store = new MemoryStore();
  const page = args => listLinks(store, new URLSearchParams(args));
  await page({});
  assert.equal(digest.mock.callCount(), 0);
  for (const code of ["one", "two"]) await store.setJSON("links/" + code + ".json", { code, url: "https://example.org" });
  const { nextCursor } = await page({ limit: 1 });
  assert.equal((await page({ cursor: nextCursor })).links[0].code, "two");
  assert.equal(digest.mock.callCount(), 1);
  await assert.rejects(page({ cursor: nextCursor, q: "other" }), { status: 422 });
});

test("visit hydration starts shard reads before slow LISTs and lends all spare slots to one link", async () => {
  const rows = ["slow", "fast"].map(id => ({ id, code: id, url: "https://example.org" }));
  const slow = Promise.withResolvers();
  let active = 0, peak = 0, shards = 0;
  const store = {
    async list({ prefix }) {
      peak = Math.max(peak, ++active);
      if (prefix.includes("/slow/")) await slow.promise;
      active--;
      return { blobs: Array.from({ length: 60 }, (_, i) => ({ key: prefix + i })) };
    },
    async get(key) {
      peak = Math.max(peak, ++active);
      if (key.startsWith("visit-shards/")) shards++;
      await setImmediate();
      active--;
      return { count: 1 };
    },
  };
  const pending = withVisitCounts(store, rows);
  await setImmediate();
  const early = shards;
  slow.resolve();
  assert.deepEqual((await pending).map(row => row.visits), [61, 61]);
  assert.ok(early > 0);
  assert.equal(peak, 25);
});

test("only list hydration tolerates missing legacy reads, shard failures always propagate", async () => {
  const row = { id: "id", code: "sale", url: "https://example.org", visits: 2 };
  const store = new MemoryStore();
  await store.setJSON("visit-shards/id/a", { count: 3 });
  const get = store.get.bind(store);
  store.get = async key => {
    if (key.startsWith("visits/")) throw Error("legacy");
    return get(key);
  };
  assert.equal((await withVisitCounts(store, [row]))[0].visits, 5);
  await assert.rejects(withVisitCount(store, row), /legacy/);
  store.get = async () => { throw Error("shard"); };
  await assert.rejects(withVisitCounts(store, [row]), /shard/);
});

test("a visit batch formats its last arrival once and retains every visit", async t => {
  let now = 1000;
  t.mock.method(Date, "now", () => now++);
  const format = t.mock.method(Date.prototype, "toISOString");
  const store = new MemoryStore(), link = { id: "batch", code: "batch" };
  await Promise.all(Array.from({ length: 32 }, () => recordVisit(store, link)));
  assert.equal(format.mock.callCount(), 1);
  assert.deepEqual([...store.data.values()], [{ count: 32, at: "1970-01-01T00:00:01.031Z" }]);
});

test("MCP unsupported methods return an uncached 405", async () => {
  const { onRequestGet } = await import("../edge-functions/api/mcp/index.js");
  const response = onRequestGet({ request: new Request("https://vyu.cc/api/mcp") });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("failed signing key imports retry and never overwrite a rotated key", async t => {
  const failed = Promise.withResolvers();
  const imports = t.mock.method(crypto.subtle, "importKey");
  imports.mock.mockImplementationOnce(() => failed.promise);
  const pending = createSession("failed");
  const rotated = await createSession("rotated");
  failed.reject(Error("import failed"));
  await assert.rejects(pending, /import failed/);
  const request = new Request("https://vyu.cc", { headers: { cookie: COOKIE_NAME + "=" + rotated } });
  assert.ok(await sessionIdentity(request, "rotated"));
  assert.equal(imports.mock.callCount(), 2);
  imports.mock.mockImplementationOnce(() => Promise.reject(Error("retry")));
  await assert.rejects(createSession("retry"), /retry/);
  assert.ok(await createSession("retry"));
});

test("base64url preserves binary bytes, views and large inputs", async () => {
  const { toBase64Url } = await import("../edge-functions/_lib.js");
  const bytes = Uint8Array.from({ length: 100000 }, (_, i) => i);
  for (const input of [bytes.buffer, bytes.subarray(5, 37), bytes.subarray(0, 0), bytes.subarray(17)]) {
    assert.equal(toBase64Url(input), Buffer.from(input).toString("base64url"));
  }
});

async function withoutStalling(task) {
  let timer;
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("blocked by another request")), 1500);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

test("a stalled cache open cannot block a locked edit or another redirect", async t => {
  const previous = globalThis.caches;
  t.after(() => { globalThis.caches = previous; resetRedirectState(); });
  resetRedirectState();
  const store = new MemoryStore(), origin = "https://vyu.cc", params = { code: "Sale" };
  setStoreFactory(() => store);
  await store.setJSON("system/installation.json", { username: "admin", sessionSecret: "editing" });
  await store.setJSON("links/Sale.json", { ...params, id: "id", url: "https://example.org/old" });
  const cookie = COOKIE_NAME + "=" + await createSession("editing");
  const started = Promise.withResolvers();
  let opens = 0, deletes = 0;
  globalThis.caches = { open() {
    if (++opens === 1) {
      started.resolve();
      return new Promise(() => {});
    }
    return { match() {}, put() {}, delete() { deletes++; } };
  } };
  const visit = () => redirect({ params, request: new Request(origin + "/Sale") });
  void visit();
  await started.promise;
  const url = "https://example.org/new";
  const request = new Request(origin + "/api/links/Sale", { method: "PATCH", headers: { cookie }, body: JSON.stringify({ url }) });
  assert.equal((await withoutStalling(edit({ request, params }))).status, 200);
  assert.equal(store.data.has("route-locks/Sale.json"), false);
  assert.equal(deletes, 1);
  const response = await withoutStalling(visit());
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), url);
  assert.equal(opens, 2);
});

test("a stalled signing key import cannot block verification with the same secret", async t => {
  const secret = "stalled";
  const cookie = COOKIE_NAME + "=" + await createSession(secret);
  await createSession("other-secret");
  const request = new Request("https://vyu.cc", { headers: { cookie } });
  const imports = t.mock.method(crypto.subtle, "importKey");
  imports.mock.mockImplementationOnce(() => new Promise(() => {}));
  void sessionIdentity(request, secret);
  assert.deepEqual(await withoutStalling(sessionIdentity(request, secret)), { username: "admin", version: 1 });
  assert.ok(await sessionIdentity(request, secret));
  assert.equal(imports.mock.callCount(), 2);
});

for (const method of ["match", "put", "delete"]) {
  test("a dead cache handle is dropped after " + method + " fails", async t => {
    const previous = globalThis.caches;
    t.after(() => { globalThis.caches = previous; resetRedirectState(); });
    const store = new MemoryStore(), origin = "https://vyu.cc", code = "Sale";
    await store.setJSON("links/Sale.json", { code, id: "id", url: "https://example.org/new" });
    let opens = 0, failures = 0, deletes = 0, updated;
    const fresh = {
      match() {},
      delete() { deletes++; },
      async put(_, response) { updated = await response.json(); },
    };
    const dead = { match() {}, put() {}, delete() {}, [method]() { failures++; throw Error("unavailable"); } };
    globalThis.caches = { open: async () => ++opens === 1 ? dead : fresh };
    await lookupLink(store, "Missing", origin);
    if (method === "delete") await invalidate(code, origin);
    if (method === "put") await lookupLink(store, code, origin);
    assert.equal(failures, 1);
    await invalidate(code, origin);
    assert.equal(deletes, 1);
    await lookupLink(store, code, origin);
    assert.equal(updated.url, "https://example.org/new");
    assert.equal(opens, 2);
  });
}

test("a late routing cache failure cannot discard a replacement or the permanent handle", async t => {
  const previous = globalThis.caches;
  t.after(() => { globalThis.caches = previous; resetRedirectState(); });
  const store = new MemoryStore(), origin = "https://vyu.cc";
  const started = Promise.withResolvers(), late = Promise.withResolvers();
  let routing = 0, permanent = 0, deleted = 0;
  globalThis.caches = { open(name) {
    if (name.includes("permanent")) {
      permanent++;
      return { delete() { deleted++; } };
    }
    if (++routing > 1) return { delete() { deleted++; } };
    return {
      match() { started.resolve(); return late.promise; },
      async delete() { throw Error("dead"); },
    };
  } };
  const pending = lookupRoot(store, "absent", origin);
  await started.promise;
  await invalidate("absent", origin);
  await invalidate("absent", origin);
  late.reject(Error("late failure"));
  await pending;
  await invalidate("absent", origin);
  assert.deepEqual({ routing, permanent, deleted }, { routing: 2, permanent: 1, deleted: 5 });
});

test("late successful key imports sign their own request without replacing a rotated key", async t => {
  const original = crypto.subtle.importKey.bind(crypto.subtle);
  const gate = Promise.withResolvers();
  const imports = t.mock.method(crypto.subtle, "importKey");
  imports.mock.mockImplementationOnce(async (...args) => { await gate.promise; return original(...args); });
  const pending = createSession("old-secret");
  const current = await createSession("new-secret");
  gate.resolve();
  const old = await pending;
  const check = (token, secret) => sessionIdentity(new Request("https://vyu.cc", {
    headers: { cookie: COOKIE_NAME + "=" + token },
  }), secret);
  assert.ok(await check(current, "new-secret"));
  assert.equal(await check(old, "new-secret"), null);
  assert.equal(imports.mock.callCount(), 2);
  assert.ok(await check(old, "old-secret"));
});
