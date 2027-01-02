import assert from "node:assert/strict";
import test from "node:test";
import { onRequestPost as login } from "../cloud-functions/api/auth/login.js";
import { passwordRecord } from "../cloud-functions/_password.js";
import { clearLoginFailures, loginGate, recordLoginFailure } from "../cloud-functions/_ratelimit.js";
import { hashSecret } from "../edge-functions/_lib.js";
import { rateKey, setStoreFactory } from "../edge-functions/_store.js";
import { MemoryStore } from "./memory-store.js";

const windowMs = 15 * 60_000;
const ip = "192.0.2.1";
const id = (await hashSecret("login:" + ip)).slice(0, 32);

test("five simultaneous failed sign-ins lock this IP until the next window", async t => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  await store.setJSON("system/installation.json", { username: "admin", sessionSecret: "fixture", ...await passwordRecord("correct") });
  let now = 100 * windowMs + 1234;
  t.mock.method(Date, "now", () => now);
  const attempt = password => login({ request: new Request("https://vyu.cc/api/auth/login", {
    method: "POST", headers: { "EO-Connecting-IP": ip }, body: JSON.stringify({ password }),
  }) });
  const failed = await Promise.all(Array.from({ length: 5 }, () => attempt("wrong")));
  assert.deepEqual(failed.map(response => response.status), [401, 401, 401, 401, 401]);
  const blocked = await attempt("correct");
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("Retry-After"), "899");
  for (let i = 0; i < 5; i++) assert.ok(store.data.has(rateKey(id + "-100-" + i)));
  assert.ok((await loginGate(store, "192.0.2.2")).allowed);
  now = 101 * windowMs;
  assert.equal((await attempt("wrong")).status, 401);
  assert.equal((await attempt("correct")).status, 200);
  assert.deepEqual([...store.data.keys()], ["system/installation.json"]);
});

test("legacy failures contribute until their own expiry and clear on success", async t => {
  const store = new MemoryStore();
  let now = 100 * windowMs;
  t.mock.method(Date, "now", () => now);
  const firstAt = now - windowMs + 5000;
  await store.setJSON(rateKey(id), { firstAt, count: 5 });
  assert.equal((await loginGate(store, ip)).retryAfter, 5);
  await store.setJSON(rateKey(id), { firstAt, count: 3 });
  const gate = await loginGate(store, ip);
  assert.ok(gate.allowed);
  await Promise.all([recordLoginFailure(store, gate), recordLoginFailure(store, gate)]);
  assert.equal((await loginGate(store, ip)).retryAfter, 5);
  now += 5000;
  const fresh = await loginGate(store, ip);
  assert.ok(fresh.allowed);
  await clearLoginFailures(store, fresh);
  assert.equal(store.data.size, 0);
});

test("limiter storage failures are best effort, including partial cleanup", async () => {
  const store = new MemoryStore();
  const fail = async () => { throw Error("unavailable"); };
  for (const method of ["get", "list"]) {
    const gate = await loginGate(Object.assign(new MemoryStore(), { [method]: fail }), ip);
    assert.ok(gate.allowed);
    await recordLoginFailure(store, gate);
    assert.equal(store.data.size, 0);
  }
  const gate = await loginGate(store, ip);
  await recordLoginFailure({ setJSON: fail }, gate);
  await Promise.all([recordLoginFailure(store, gate), recordLoginFailure(store, gate)]);
  const [first] = store.data.keys();
  store.delete = key => key === first ? fail() : store.data.delete(key);
  await clearLoginFailures(store, await loginGate(store, ip));
  assert.deepEqual([...store.data.keys()], [first]);
});

test("a partial cleanup cannot lock early or hide subsequent failures", async t => {
  t.mock.method(Date, "now", () => 100 * windowMs);
  const store = new MemoryStore();
  await store.setJSON(rateKey(id + "-100-4"), true);
  await store.setJSON(rateKey(id + "-101-0"), true);
  const gate = await loginGate(store, ip);
  assert.ok(gate.allowed);
  await Promise.all(Array.from({ length: 4 }, () => recordLoginFailure(store, gate)));
  assert.equal((await loginGate(store, ip)).allowed, false);
  // A successful request that began before those failures clears only its snapshot.
  await clearLoginFailures(store, gate);
  assert.ok(store.data.has(rateKey(id + "-101-0")));
  assert.equal(store.data.size, 5);
  assert.ok((await loginGate(store, ip)).allowed);
});
