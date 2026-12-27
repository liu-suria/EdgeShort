import assert from "node:assert/strict";
import test from "node:test";
import { getLink, updateLink } from "../edge-functions/_links.js";
import { listLinks } from "../edge-functions/_link-page.js";
import { onRequestGet } from "../edge-functions/[code].js";
import { setStoreFactory } from "../edge-functions/_storage.js";
import { MemoryStore } from "./memory-store.js";

test("list, detail, update and redirect agree at the expiry boundary", async t => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const origin = "https://667989.xyz";
  const path = "team/sale";
  const expiresAt = "2030-01-01T00:00:00.000Z";
  t.mock.method(Date, "now", () => Date.parse(expiresAt));
  await store.setJSON("links/team~sale.json", {
    code: path, id: "stable", url: "https://example.org/", visits: 3, expiresAt,
  });
  await store.setJSON("visits/team~sale.json", { count: 2 });
  await store.setJSON("visit-shards/stable/worker.json", { count: 4, at: expiresAt });
  await store.setJSON("domains/registry.json", [{ group: "team", status: "active", hostname: "go.example.test" }]);
  const { link } = await updateLink(store, path, { title: "Sale" }, { origin });
  assert.equal(link.visits, 9);
  assert.equal(link.lastVisitAt, expiresAt);
  assert.equal(link.status, "expired");
  assert.equal(link.platformUrl, "https://vyu.cc/team/sale");
  assert.equal(link.shortUrl, "https://go.example.test/sale");
  assert.deepEqual((await getLink(store, path, origin)).link, link);
  assert.deepEqual((await listLinks(store, new URLSearchParams("status=expired"), origin)).links, [link]);
  const request = new Request(origin + "/" + path);
  const response = await onRequestGet({ request, params: { group: "team", code: "sale" } });
  assert.equal(response.status, 410);
  assert.equal((await getLink(store, path)).link.visits, 9);
});
