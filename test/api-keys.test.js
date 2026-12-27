import assert from "node:assert/strict";
import test from "node:test";
import { issueApiKey, publicApiKey } from "../edge-functions/_api-keys.js";
import { onRequestPost as start } from "../edge-functions/api/device/start.js";
import { onRequestPost as mcp } from "../edge-functions/api/mcp/index.js";
import { MemoryStore } from "./memory-store.js";

test("manual and paired keys retain their names, ownership and private storage shape", async () => {
  const store = new MemoryStore();
  const name = "a".repeat(60);
  const manual = await issueApiKey(store, "admin", name);
  const options = { deviceId: "0123456789abcdef" };
  const device = await issueApiKey(store, "editor", name, options);
  assert.equal(manual.name, name.slice(0, 48));
  assert.equal(device.name, name);
  assert.equal(device.id, options.deviceId);
  assert.equal(await issueApiKey(store, "admin", "other", options), null);
  for (const [key, owner, source] of [[manual, "admin", undefined], [device, "editor", "device"]]) {
    const row = await store.get("api-keys/" + key.id + ".json");
    assert.equal(row.owner, owner);
    assert.equal(row.source, source);
    assert.equal(row.value, undefined);
    assert.equal(key.hash, undefined);
    const { value, ...visible } = key;
    assert.equal(row.prefix, value.slice(0, 12));
    assert.deepEqual(publicApiKey(row), visible);
  }
});

test("MCP and pairing reject branded or cross-origin requests before reading credentials", async () => {
  for (const handler of [start, mcp]) {
    for (const [host, origin] of [["brand.test", "https://brand.test"], ["vyu.cc", "https://667989.xyz"]]) {
      const request = new Request("https://" + host, { method: "POST", headers: { Origin: origin } });
      assert.equal((await handler({ request })).status, 403);
    }
  }
});
