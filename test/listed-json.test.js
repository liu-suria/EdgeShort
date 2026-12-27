import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { MemoryStore } from "./memory-store.js";
import { listLinks } from "../edge-functions/_link-page.js";
import { withVisitCount, listApiKeys, setStoreFactory } from "../edge-functions/_storage.js";
import { findKey } from "../edge-functions/_api-keys.js";
import { hashSecret } from "../edge-functions/_lib.js";
import { onRequestHead } from "../edge-functions/[code].js";
import { resetRedirectState } from "../edge-functions/_redirect.js";

const tag = row => createHash("sha256").update(JSON.stringify(row)).digest("hex");
class VersionedStore extends MemoryStore {
  async list(options) {
    assert.equal(options.consistency, "strong");
    const page = await super.list(options);
    for (const blob of page.blobs) blob.etag = "&quot;" + tag(this.data.get(blob.key)) + "&quot;";
    return page;
  }
  async getWithHeaders(key, options) {
    assert.equal(options.consistency, "strong");
    const row = await super.get(key);
    return row && { body: JSON.stringify(row), headers: { etag: '"' + tag(row) + '"' } };
  }
}
const old = { code: "team/sale", id: "first", url: "https://example.org/old" };
const key = "links/team~sale.json";
const page = (store, groups, q = "") => listLinks(store, new URLSearchParams({ q }), "https://vyu.cc",
  { user: { role: "member", groups } });

test("warm listings always recheck membership, versions, grants and live counters", async () => {
  const store = new VersionedStore();
  await store.setJSON(key, old);
  await store.setJSON("links/other~sale.json", { ...old, code: "other/sale", id: "other" });
  await store.setJSON("visit-shards/first/a.json", { count: 3 });
  const first = await page(store, ["team", "other"]);
  assert.equal(first.links.length, 2);
  store.reads = 0;
  const warm = await page(store, ["team"]);
  assert.deepEqual(warm.links.map(link => [link.path, link.visits]), [["team/sale", 3]]);
  assert.equal(store.reads, 2); // legacy counter and domain registry
  assert.deepEqual((await page(store, [])).links, []);
  await assert.rejects(listLinks(store, new URLSearchParams("group=team"), "", {
    user: { role: "member", groups: ["other"] },
  }), { status: 403 });
  await store.setJSON("visit-shards/first/a.json", { count: 6 });
  await store.setJSON("visit-shards/first/b.json", { count: 2 });
  assert.equal((await withVisitCount(store, old)).visits, 8);
  await store.delete("visit-shards/first/a.json");
  assert.equal((await page(store, ["team"])).links[0].visits, 2);
  await store.delete(key);
  assert.deepEqual((await page(store, ["team"])).links, []);
  const next = { ...old, id: "second", url: "https://example.org/new" };
  await store.setJSON(key, next);
  assert.deepEqual((await page(store, ["team"], "old")).links, []);
  const [reused] = (await page(store, ["team"])).links;
  assert.equal(reused.url, next.url);
  assert.equal(reused.visits, 0);
  // The listing cache must never supply a redirect.
  await store.setJSON(key, old);
  resetRedirectState();
  setStoreFactory(() => store);
  const response = await onRequestHead({ params: { group: "team", code: "sale" },
    request: new Request("https://vyu.cc/team/sale", { method: "HEAD" }) });
  assert.equal(response.headers.get("location"), old.url);
});

test("a late body cannot poison a newer version or a different store", async () => {
  const store = new VersionedStore();
  await store.setJSON(key, old);
  const get = store.getWithHeaders.bind(store);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  store.getWithHeaders = async (...args) => {
    const snapshot = await get(...args);
    store.getWithHeaders = get;
    started.resolve();
    await resume.promise;
    return snapshot;
  };
  const pending = page(store, ["team"]);
  await started.promise;
  const changed = { ...old, title: "updated" };
  await store.setJSON(key, changed);
  assert.equal((await page(store, ["team"])).links[0].title, changed.title);
  resume.resolve();
  await pending;
  assert.equal((await page(store, ["team"])).links[0].title, changed.title);
  const other = new VersionedStore();
  await other.setJSON(key, changed);
  await page(other, ["team"]);
  assert.equal(other.reads, 3);
});

test("missing, weak and mismatched validators never seed a later hit", async () => {
  for (const etag of [undefined, "", 'W/"' + tag(old) + '"', tag({})]) {
    const store = new VersionedStore();
    await store.setJSON(key, old);
    const get = store.getWithHeaders.bind(store);
    store.getWithHeaders = async (...args) => {
      const response = await get(...args);
      response.headers.etag = etag;
      return response;
    };
    await page(store, ["team"]);
    store.reads = 0;
    await page(store, ["team"]);
    assert.equal(store.reads, 3);
  }
});

test("legacy authentication ignores usage while management keeps it and revocation stays live", async () => {
  const store = new MemoryStore();
  const token = "legacy-fixture-token-0123";
  const record = { id: "old", owner: "admin", hash: await hashSecret(token) };
  await store.setJSON("api-keys/old.json", record);
  await store.setJSON("api-key-usage/old.json", { at: "2026-10-01" });
  assert.equal((await findKey(store, token)).id, "old");
  assert.equal(store.reads, 1);
  assert.equal((await listApiKeys(store, "admin"))[0].lastUsedAt, "2026-10-01");
  await store.setJSON("api-keys/old.json", { ...record, revokedAt: "2026-10-02" });
  assert.equal(await findKey(store, token), null);
});
