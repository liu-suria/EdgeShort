import assert from "node:assert/strict";
import test from "node:test";
import { format } from "node:util";
import { liveIdentity } from "../edge-functions/_accounts.js";
import { issueApiKey } from "../edge-functions/_api-keys.js";
import { errorResponse, json, readJson } from "../edge-functions/_lib.js";
import { setStoreFactory } from "../edge-functions/_storage.js";
import { onRequestPost as start } from "../edge-functions/api/device/start.js";
import { onRequestPost as mcp } from "../edge-functions/api/mcp/index.js";
import { MemoryStore } from "./memory-store.js";

const post = (body, headers) => new Request("https://vyu.cc/", {
  method: "POST", body, headers: { "Content-Type": "application/json", ...headers },
});

test("member records must bind the requested identity to an explicit list of valid groups", async () => {
  const store = new MemoryStore();
  for (const invalid of [{ groups: undefined }, { groups: "sales" }, { groups: [""] }, { username: "other" }]) {
    await store.setJSON("users/editor.json", { username: "editor", enabled: true, version: 1, groups: [], ...invalid });
    assert.equal(await liveIdentity(store, "editor"), null);
    assert.equal(await liveIdentity(store, "editor", 1), null);
  }
});

test("storage exceptions never print private SDK detail", t => {
  const log = t.mock.method(console, "error", () => {});
  const failure = Object.assign(Error("private fixture"), { code: "private fixture", status: 502 });
  assert.equal(errorResponse(failure, json, "save failed").status, 500);
  const output = format(...log.mock.calls[0].arguments);
  assert.match(output, /save failed/);
  assert.match(output, /502/);
  assert.doesNotMatch(output, /private fixture/);
});

test("pairing distinguishes invalid JSON from an upstream HTTP failure", async t => {
  t.mock.method(console, "error", () => {});
  const store = new MemoryStore();
  setStoreFactory(() => store);
  store.get = async () => { throw Object.assign(Error("storage unavailable"), { status: 403 }); };
  assert.equal((await start({ request: post("{") })).status, 400);
  const response = await start({ request: post("{}") });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "temporarily_unavailable" });
});

test("JSON byte limits hold even without Content-Length, including MCP", async () => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const key = await issueApiKey(store, "admin", "test");
  const raw = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: { q: "文".repeat(6000) } });
  const request = post(raw, { Authorization: "Bearer " + key.value });
  assert.equal(request.headers.has("Content-Length"), false);
  assert.equal((await mcp({ request })).status, 413);
  await assert.rejects(readJson(post(raw)), { status: 413 });
  assert.deepEqual(await readJson(post("{}".padEnd(10_240))), {});
  const rpc = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "list_links", arguments: { q: "\ud800" } } });
  const search = await mcp({ request: post(rpc, { Authorization: "Bearer " + key.value }) });
  assert.equal((await search.json()).result.structuredContent.total, 0);
});
