import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { makeCode } from "../edge-functions/_link-model.js";
import { COOKIE_NAME, createSession, sessionIdentity } from "../edge-functions/_session.js";
import { lookupLink, lookupRoot, resetRedirectState } from "../edge-functions/_redirect.js";
import { recordVisit } from "../edge-functions/_visit-shards.js";
import { withVisitCount, withVisitCounts } from "../edge-functions/_storage.js";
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

test("session imports coalesce, rotate with the secret and only match whole cookie names", async t => {
  const imports = t.mock.method(crypto.subtle, "importKey");
  const [token] = await Promise.all([createSession("first", "member", 9), createSession("first")]);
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

test("cache opens are shared by name, transient failures retry and reset/provider changes reopen", async t => {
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
