import test from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "./memory-store.js";
import { createGroup } from "../edge-functions/_groups.js";
import { changeDomain } from "../edge-functions/_domains.js";
import { createLink, updateLink, deleteLink, getLink } from "../edge-functions/_links.js";
import { recordVisit } from "../edge-functions/_visit-shards.js";
import { onRequestGet as redirect } from "../edge-functions/[code].js";
import { resetRedirectState } from "../edge-functions/_redirect.js";
import { setStoreFactory } from "../edge-functions/_storage.js";

test("both aliases, brand member and default are blocked on writes and pending activation", async () => {
  const s = new MemoryStore(), origin = "https://vyu.cc", ctx = {origin,host:"vyu.cc"}, admin = {role:"admin", username:"owner"};
  await createGroup(s,{name:"gome"},origin);
  await changeDomain(s,"gome",{action:"configure",hostname:"go.example.test"},admin,origin);
  const { link } = await createLink(s,{group:"gome",code:"sale",url:"https://example.org/product"},ctx);
  for(const url of [link.platformUrl,link.brandUrl,"https://667989.xyz/gome/sale?x=1","https://go.example.test/","https://vyu.cc/gome","https://go.example.test/%73ale/"]) {
    await assert.rejects(updateLink(s,"gome/sale",{url},ctx),{status:422});
    await assert.rejects(createLink(s,{group:"gome",code:"copy",url},ctx),{status:422});
  }
  await createGroup(s,{name:"events"},origin);
  await createLink(s,{group:"events",code:"sale",url:"https://new.example.test/sale"},ctx);
  await assert.rejects(changeDomain(s,"events",{action:"configure",hostname:"new.example.test"},admin,origin),{status:422});
  assert.equal((await getLink(s,"gome/sale")).link.url,"https://example.org/product");
});

test("counter retries use the same cumulative value; rename and code reuse keep separate identities",async()=>{
  const s=new MemoryStore(); setStoreFactory(()=>s);
  await createLink(s,{code:"deal",url:"https://example.org"});
  const old=await s.get("links/deal.json");
  const put=s.setJSON.bind(s); let failed=false;
  s.setJSON=async(k,v,o)=>{await put(k,v,o); if(k.startsWith("visit-shards/")&&!failed){failed=true;throw Error("lost ack");}};
  await recordVisit(s,old);
  await updateLink(s,"deal",{code:"next"});
  await recordVisit(s,old); // a still-warm mapping belongs to the same record.
  assert.equal((await getLink(s,"next")).link.visits,2);
  await deleteLink(s,"next"); await createLink(s,{code:"next",url:"https://example.org/new"});
  await recordVisit(s,old);
  assert.equal((await getLink(s,"next")).link.visits,0);
  s.setJSON=async(k,v,o)=>{if(k.startsWith("visit-shards/"))throw Error("telemetry unavailable");return put(k,v,o);};
  const result=await redirect({params:{code:"next"},request:new Request("https://vyu.cc/next")});
  assert.equal(result.status,302); assert.equal(result.headers.get("X-EdgeShort-Visit"),"degraded");
});

test("a suspended root lookup cannot repopulate the cache after an edit", async () => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const code = "delayed";
  const origin = "https://vyu.cc";
  await createLink(store, { code, url: "https://example.org/old" }, { origin });
  const get = store.get.bind(store);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  store.get = async (key, options) => {
    const snapshot = await get(key, options);
    if (key === "links/delayed.json") {
      store.get = get;
      started.resolve();
      await resume.promise;
    }
    return snapshot;
  };
  const visit = () => redirect({ params: { code }, request: new Request(origin + "/" + code, { method: "HEAD" }) });
  const pending = visit();
  await started.promise;
  await updateLink(store, code, { url: "https://example.org/new" }, { origin });
  resume.resolve();
  await pending;
  assert.equal((await visit()).headers.get("Location"), "https://example.org/new");
});

test("a later visit never overwrites a batch with two lost acknowledgements", async () => {
  const store = new MemoryStore();
  await createLink(store, { code: "burst", url: "https://example.org/" });
  const link = await store.get("links/burst.json");
  const put = store.setJSON.bind(store);
  await recordVisit(store, link);
  let failures = 2;
  store.setJSON = async (...args) => {
    await put(...args);
    if (failures-- > 0) throw Error("ack lost");
  };
  const pending = Promise.allSettled(Array.from({ length: 5 }, () => recordVisit(store, link)));
  await Promise.resolve(); // Queue another batch while the first write is still settling.
  const next = recordVisit(store, link);
  const batch = await pending;
  assert.ok(batch.every(result => result.status === "rejected"));
  await next;
  assert.equal((await getLink(store, "burst")).link.visits, 7);
});

test("rename and group upgrade preserve the original visit time and ignore orphan counters", async () => {
  const store = new MemoryStore();
  const original = { count: 4, at: "2025-01-01T00:00:00.000Z" };
  await createLink(store, { code: "start", url: "https://example.org/" });
  await store.setJSON("visits/start.json", original);
  await store.setJSON("visits/finish.json", { count: 90, at: "2025-12-01T00:00:00.000Z" });
  const { link } = await updateLink(store, "start", { code: "finish" });
  assert.equal(link.visits, original.count);
  assert.equal(link.lastVisitAt, original.at);
  await createGroup(store, { name: "finish", upgradeRoot: true }, "https://vyu.cc");
  assert.equal((await getLink(store, "finish/home")).link.lastVisitAt, original.at);
});

test("retrying a root upgrade publishes the latest confirmed target, even after warming home", async () => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const origin = "https://vyu.cc", code = "retry";
  const upgrade = () => createGroup(store, { name: code, upgradeRoot: true }, origin);
  const head = params => redirect({ params, request: new Request(origin + "/retry", { method: "HEAD" }) });
  await createLink(store, { code, url: "https://example.org/first" }, { origin });
  const put = store.setJSON.bind(store);
  store.setJSON = async (key, value, options) => {
    if (value.kind === "group") throw Error("interrupted before root commit");
    return put(key, value, options);
  };
  await assert.rejects(upgrade(), /interrupted/);
  store.setJSON = put;
  const home = { group: code, code: "home" };
  assert.equal((await head(home)).headers.get("location"), "https://example.org/first");
  const url = "https://example.org/latest";
  await updateLink(store, code, { url }, { origin });
  await upgrade();
  assert.equal((await head({ code })).headers.get("location"), url);
  assert.equal((await head(home)).headers.get("location"), url);
});

test("a legacy default remains bound through its first edit but never follows a reused code", async () => {
  const store = new MemoryStore();
  setStoreFactory(() => store);
  const origin = "https://vyu.cc", code = "legacy";
  await store.setJSON("links/legacy.json", { code, kind: "group", defaultCode: "home", defaultId: null });
  await store.setJSON("links/legacy~home.json", { code: "legacy/home", url: "https://example.org/old" });
  const head = () => redirect({ params: { code }, request: new Request(origin + "/" + code, { method: "HEAD" }) });
  assert.equal((await head()).status, 302);
  await updateLink(store, "legacy/home", { url: "https://example.org/new" }, { origin });
  assert.equal((await head()).headers.get("location"), "https://example.org/new");
  await store.setJSON("links/legacy~home.json", { code: "legacy/home", id: "different", url: "https://example.org/other" });
  resetRedirectState();
  assert.equal((await head()).status, 404);
});
