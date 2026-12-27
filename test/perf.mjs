// Run from the tree under test. Fixture setup and assertions are outside the timer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const load = file => import(pathToFileURL(resolve(file)));
const edge = path => load("edge-functions/" + path + ".js");
const { MemoryStore } = await load("test/memory-store.js");
const storage = await edge("_storage");
const { listLinks } = await edge("_link-page");
const { findKey } = await edge("_api-keys");
const { resetRedirectState } = await edge("_redirect");
const { onRequestGet: redirect } = await edge("[code]");
const { onRequestGet: brand } = await edge("internal/domains/resolve");
const { onRequestGet: session } = await edge("api/auth/session");
const { createSession, COOKIE_NAME } = await edge("_session");
const { hashSecret } = await edge("_lib");
const origin = "https://vyu.cc";
const at = "2026-01-01T00:00:00.000Z";
const hash = text => createHash("sha256").update(text).digest("hex");
const data = new Map();
const domains = [], members = [];
for (let i = 0; i < 101; i++) {
  const name = "g" + String(i).padStart(3, "0");
  data.set("group-names/" + name + ".json", { name });
  data.set("links/" + name + ".json", { kind: "group", code: name, id: "group-" + i,
    defaultCode: "sale000", defaultId: name + "-0", expiresAt: null });
  if (i < 51) domains.push({ group: name, id: String(i), status: "active", hostname: name + ".example.test" });
  for (let j = 0; j < (i ? 40 : 1000); j++) {
    const code = name + "/sale" + String(j).padStart(3, "0"), id = name + "-" + j;
    const link = { id, code, title: i === 100 && j === 39 ? "needle" : "夏季活动 " + j,
      url: "https://example.org/product/" + id, createdAt: at, updatedAt: at, expiresAt: null };
    members.push(link);
    data.set(storage.recordKey(code), link);
    if (j % 4 === 0) data.set(storage.visitsKey(code), { count: 7, at });
    for (let k = 0; k < 2; k++) data.set("visit-shards/" + id + "/" + k + ".json", { count: 3, at });
  }
}
data.set("links/promo.json", { code: "promo", id: "promo", url: "https://example.org/promo" });
data.set(storage.domainRegistryKey, domains);
data.set("system/installation.json", { username: "admin", sessionSecret: "fixture" });
for (let i = 0; i < 125; i++) {
  const id = i.toString(16).padStart(16, "0");
  data.set("api-keys/" + id + ".json", { id, name: "test-" + i, owner: "admin",
    hash: await hashSecret("legacy-fixture-token-" + i), createdAt: at, revokedAt: null });
  data.set(storage.usageKey(id), { at });
}
const cookie = COOKIE_NAME + "=" + await createSession("fixture");
const keys = [...data.keys()].sort();
const tags = new Map(keys.map(key => [key, '"' + hash(JSON.stringify(data.get(key))) + '"']));
console.log(hostname(), process.version, "fixture", hash(JSON.stringify([...data])), "30 ms/op");

// Constant latency per Blob request. Only redirects write, into their own store.
// The sorted index avoids charging a full JS Map scan for a prefix lookup.
class BlobFixture extends MemoryStore {
  constructor() {
    super();
    this.data = new Map(data);
    this.lists = 0;
  }
  async get(key) { await sleep(30); return super.get(key); }
  async getWithHeaders(key) {
    const row = await this.get(key);
    return row && { body: JSON.stringify(row), headers: { etag: tags.get(key) } };
  }
  async setJSON(...args) { await sleep(30); return super.setJSON(...args); }
  async list({ prefix = "", cursor = "", limit = Infinity }) {
    let lo = 0, hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] < prefix || keys[mid] <= cursor) lo = mid + 1;
      else hi = mid;
    }
    const blobs = [];
    while (keys[lo]?.startsWith(prefix) && blobs.length < limit) {
      const key = keys[lo++];
      blobs.push({ key, etag: tags.get(key) });
    }
    const pages = Math.max(1, Math.ceil(blobs.length / 1000));
    this.lists += pages;
    await sleep(30 * pages);
    return { blobs, cursor: keys[lo]?.startsWith(prefix) ? blobs.at(-1).key : undefined };
  }
}

async function bench(name, run, { cold = false, prime = false } = {}) {
  let store = new BlobFixture();
  if (prime) await run(store);
  const times = [], counts = [], outputs = new Set();
  for (let i = 0; i < 5; i++) {
    if (cold) store = new BlobFixture();
    store.reads = store.writes = store.lists = 0;
    storage.setStoreFactory(() => store);
    const start = performance.now();
    const { result, ms } = await run(store);
    times.push(ms ?? performance.now() - start);
    counts.push([store.lists, store.reads, store.writes]);
    outputs.add(hash(JSON.stringify(result)).slice(0, 16));
  }
  assert.equal(outputs.size, 1, name);
  times.sort((a, b) => a - b);
  const mean = times.reduce((a,b) => a+b) / times.length;
  const variance = times.reduce((sum, x) => sum + (x - mean) ** 2, 0) / times.length;
  console.log(JSON.stringify({ name, median: times[2], p95: times.at(-1), variance,
    times, counts: [...new Set(counts.map(c => c.join("/")))], digest: [...outputs][0] }));
}

const page = query => async store => ({ result: await listLinks(store, new URLSearchParams(query), origin) });
async function dashboard() {
  const request = new Request(origin + "/api/auth/session?dashboard=1", { headers: { cookie } });
  const result = await (await session({ request })).json();
  assert.equal(result.page.links.length, 20);
  assert.equal(result.page.groups.length, 101);
  return { result };
}

async function browserBench() {
  const { chromium } = await load(process.env.PW_CORE + "/index.mjs");
  const { startPreview } = await load("test/preview.mjs");
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  console.log("Chromium", browser.version());
  try {
    const widths = [1440, 1280, 1024, 768, 390];
    const filter = [];
    await bench("dashboardChrome", async store => {
      const app = await startPreview(0, { store, fresh: true });
      const page = await browser.newPage({ viewport: { width: widths.shift(), height: 850 } });
      const errors = [];
      let bootRequests = 0;
      page.on("request", req => { if (req.url().endsWith("/api/auth/session?dashboard=1")) bootRequests++; });
      page.on("pageerror", e => errors.push(e.message));
      await page.context().addCookies([{ name: COOKIE_NAME, value: cookie.split("=")[1], url: "https://127.0.0.1/" }]);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150,
        downloadThroughput: 187500, uploadThroughput: 93750 });
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      try {
        await page.goto(app.origin + "/admin/");
        const rows = page.locator("#links-table tr");
        await rows.nth(19).waitFor({ timeout: 10000 });
        const mark = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const ms = await mark();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        const start = await page.evaluate(() => performance.now());
        await page.fill("#search", "sale019");
        await page.waitForFunction(() => document.querySelectorAll("#links-table tr").length === 1);
        filter.push((await mark()) - start);
        assert.deepEqual(errors, []);
        assert.equal(bootRequests, 1);
        return { result: await rows.first().locator(".destination").textContent(), ms };
      } finally { await page.close(); await app.close(); }
    }, { cold: true });
    await bench("filterChrome", () => ({ ms: filter.shift(), result: true }));
  } finally { await browser.close(); }
}

if (process.argv.includes("--browser")) {
  await browserBench();
} else {
  await bench("coldImport", () => ({ result: true, ms: Number(execFileSync(process.execPath,
    ["--input-type=module", "-e", 'const t=performance.now();await import("./edge-functions/[code].js");console.log(performance.now()-t)'])) }));
  const visit = async (code, method = "GET") => {
    const res = code ? await redirect({ params: { code }, request: new Request(origin + "/" + code, { method }) })
      : await brand({ request: new Request("https://g000.example.test/internal/domains/resolve?member=sale000") });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("X-EdgeShort-Visit"), method === "GET" ? "stored" : "skipped");
    return { result: res.headers.get("location") };
  };
  await bench("coldRoot", () => { resetRedirectState(); return visit("promo"); });
  await bench("hotRoot", () => visit("promo"), { prime: true });
  await bench("coldBrand", () => { resetRedirectState(); return visit(); });
  await bench("session", dashboard, { cold: true });
  await bench("legacyKey", async store => ({ result: (await findKey(store, "legacy-fixture-token-124")).id }));
  await bench("visits100", async store => ({ result: await storage.withVisitCounts(store, members.slice(0, 100)) }), { prime: true });
  await bench("sparseCursor", page("limit=20&q=needle"), { prime: true });
  await bench("exactCold1k", page("group=g000&offset=0&q=needle"), { cold: true });
  await bench("exactWarm5k", page("offset=0&q=needle"), { prime: true });
}
