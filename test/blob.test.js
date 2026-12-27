import assert from "node:assert/strict";
import test from "node:test";
import { withRouteLocks } from "../edge-functions/_route-lock.js";
import { readMappingPage } from "../edge-functions/_storage.js";
import { MemoryStore } from "./memory-store.js";

test("partial acquisition releases only owned locks, including on storage failure", async () => {
  const store = new MemoryStore();
  await store.setJSON("route-locks/b.json", { since: "other writer" });
  const run = () => withRouteLocks(store, ["b", "a", "a"], () => assert.fail("must not run"));
  await assert.rejects(run(), { status: 409 });
  assert.equal(store.writes, 2);
  assert.deepEqual([...store.data], [["route-locks/b.json", { since: "other writer" }]]);
  const put = store.setJSON.bind(store);
  const failure = new Error("unavailable");
  store.setJSON = async (key, ...args) => {
    if (key === "route-locks/b.json") throw failure;
    return put(key, ...args);
  };
  await assert.rejects(run(), error => error === failure);
  assert.deepEqual([...store.data.keys()], ["route-locks/b.json"]);
  await assert.rejects(withRouteLocks(store, ["a", "a"], async () => {
    assert.match((await store.get("route-locks/a.json")).since, /Z$/);
    throw failure;
  }), error => error === failure);
  assert.equal(await store.get("route-locks/a.json"), null);
});

test("root-only pagination charges skipped members without reading their bodies", async () => {
  const store = new MemoryStore();
  await store.setJSON("links/a~b.json", { code: "a/b" });
  await store.setJSON("links/z.json", { code: "z" });
  const first = await readMappingPage(store, "", 1);
  assert.equal(first.examined, 1);
  assert.deepEqual(first.rows, []);
  assert.equal(store.reads, 0);
  assert.deepEqual((await readMappingPage(store, "", 1, first.cursor)).rows, [{ code: "z" }]);
  assert.deepEqual((await readMappingPage(store, "a", 2)).rows, [{ code: "a/b" }]);
  assert.equal((await readMappingPage(store, null, 2)).rows.length, 2);
});
