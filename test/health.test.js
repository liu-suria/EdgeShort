import assert from "node:assert/strict";
import test from "node:test";
import { MemoryStore } from "./memory-store.js";
import { listAccounts, updateAccount } from "../cloud-functions/_users.js";
import { hasLinkMatching, setStoreFactory, stageLinkMove } from "../edge-functions/_storage.js";
import { lookupLink, lookupRoot, resetRedirectState } from "../edge-functions/_redirect.js";
import { issueApiKey } from "../edge-functions/_api-keys.js";
import { requireApiKey } from "../edge-functions/_api.js";

test("usage rollover preserves recent throttles", async () => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const authenticate = value => requireApiKey({ request: new Request("https://example.org", { headers: { "X-API-Key": value } }) });
  let recent;
  for (let i = 0; i < 202; i++) {
    const { value } = await issueApiKey(store, "admin", "test");
    if (i === 199) recent = value;
    assert.ok((await authenticate(value)).key);
  }
  const before = store.writes;
  await authenticate(recent);
  assert.equal(store.writes, before);
});

test("domain scans follow cursors, reuse validated bodies and stop early", async () => {
  const etag = "a".repeat(32);
  let reads = 0;
  const store = {
    async list({ cursor, paginate, consistency }) {
      assert.equal(paginate, false);
      assert.equal(consistency, "strong");
      assert.notEqual(cursor, "unused");
      return { blobs: [{ key: cursor || "first", etag }], cursor: cursor ? "unused" : "second" };
    },
    async getWithHeaders(key) { reads++; return { body: JSON.stringify({ url: key }), headers: { etag } }; },
  };
  for (let i = 0; i < 2; i++) assert.ok(await hasLinkMatching(store, row => row.url === "second"));
  assert.equal(reads, 2);
});

test("user and grant reads stay bounded", async () => {
  const store = new MemoryStore();
  const groups = Array.from({ length: 64 }, (_, i) => "group" + i);
  for (const name of groups) {
    await store.setJSON("users/" + name + ".json", { username: name, revision: 1 });
    await store.setJSON("links/" + name + ".json", { kind: "group" });
  }
  let active = 0, peak = 0;
  const get = store.get.bind(store);
  store.get = async key => {
    peak = Math.max(++active, peak);
    await Promise.resolve();
    active--;
    return get(key);
  };
  assert.equal((await listAccounts(store)).length, groups.length);
  assert.equal((await updateAccount(store, groups[0], { groups })).groups.length, groups.length);
  assert.ok(peak <= 25, String(peak));
});

test("counter read failure leaves no new staged mapping", async () => {
  const store = new MemoryStore();
  store.get = async () => { throw Error("counter unavailable"); };
  await assert.rejects(stageLinkMove(store, "old", { code: "new", id: "id" }), /counter unavailable/);
  assert.equal(store.data.has("links/new.json"), false);
});

test("strong root wins over contradictory permanent entries", async t => {
  const store = new MemoryStore(), origin = "https://example.org";
  const stale = { code: "abc", url: origin + "/old", id: "id" };
  const previous = globalThis.caches;
  t.after(() => { globalThis.caches = previous; resetRedirectState(); });
  const start = Date.now();
  let now = start, permanent;
  t.mock.method(Date, "now", () => now);
  globalThis.caches = { open: name => name.includes("permanent") && {
    match: () => permanent && Response.json(permanent),
    delete: () => { permanent = null; },
    put: async (_, response) => { permanent = await response.json(); },
  } };
  for (const current of [null, { ...stale, url: origin + "/new" }, { ...stale, id: "other" }, { ...stale, expiresAt: "2020-01-01" },
    { ...stale, url: origin + "/temporary", expiresAt: new Date(start + 10000).toISOString() }]) {
    now = start;
    resetRedirectState();
    await store.setJSON("links/abc.json", stale);
    permanent = null;
    await lookupLink(store, "abc", origin);
    await store.setJSON("links/abc.json", current);
    const root = await lookupRoot(store, "abc", origin);
    assert.deepEqual(await lookupLink(store, "abc", origin, undefined, root), { link: current, source: "miss" });
    if (!current || current.expiresAt) {
      assert.equal(permanent, null);
      assert.deepEqual((await lookupLink(store, "abc", origin)).link, current);
      now += 31000;
      const warmRoot = await lookupRoot(store, "abc", origin);
      assert.deepEqual((await lookupLink(store, "abc", origin, undefined, warmRoot)).link, current);
    }
  }
});

test("a different store with the same key id gets its own usage write", async () => {
  const first = new MemoryStore(), second = new MemoryStore();
  const { value, id } = await issueApiKey(first, "admin", "usage");
  const key = "api-keys/" + id + ".json";
  await second.setJSON(key, await first.get(key));
  for (const store of [first, second]) {
    setStoreFactory(() => store);
    const request = new Request("https://example.org", { headers: { "X-API-Key": value } });
    assert.ok((await requireApiKey({ request })).key);
    assert.ok(await store.get("api-key-usage/" + id + ".json"));
  }
});
