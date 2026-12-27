import { MEMBER_SEPARATOR, pathFile } from "../link-query.js";
import { listedJSON } from "./_listed-json.js";
import { writeIfNew } from "./_blob.js";
import { shardPrefix } from "./_visit-shards.js";
import { getStore } from "@edgeone/pages-blob";
import { isLinkPath, linkId } from "./_link-model.js";

const STORE_NAME = "edgeshort-links";
export const READ_CONCURRENCY = 25;

let factory = () => getStore(STORE_NAME);
let instance = null;

export function getLinkStore() {
  // Makers creates this Blob namespace automatically on its first use. No
  // dashboard binding or storage credential is needed inside an Edge Function.
  return (instance ||= factory());
}

// Test hook: lets unit tests swap in an in-memory store.
export function setStoreFactory(next) {
  factory = next;
  instance = null;
}

// Link config and visit counters live in separate blobs on purpose: the counter
// is a read-modify-write that cannot be atomic, so it must never share a record
// with data that an admin edit could overwrite.
const linkPrefix = "links/";
const groupPrefix = "group-names/";
const apiKeyPrefix = "api-keys/";
export const recordKey = code => linkPrefix + pathFile(code);
export const visitsKey = code => "visits/" + pathFile(code);
export const groupIndexKey = name => groupPrefix + name + ".json";
export const userPrefix = "users/";
export const userKey = name => userPrefix + name + ".json";
const apiKeyKey = id => apiKeyPrefix + id + ".json";
export const usageKey = (id) => `api-key-usage/${id}.json`;
export const rateKey = (id) => `ratelimit/${id}.json`;

export const domainRegistryKey = "domains/registry.json";

export async function domainRegistry(store) {
  return await store.get(domainRegistryKey, { type: "json", consistency: "strong" }) ?? [];
}

const asObject = (value) => (value && typeof value === "object" ? value : null);

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function listKeys(store, prefix) {
  const { blobs = [] } = await store.list({ prefix, consistency: "strong" });
  return blobs.map(({ key }) => key);
}

// null scans all mappings, "" selects only roots, a name selects its members.
// Charge skipped keys to the scan budget and preserve the SDK continuation.
export async function readMappingPage(store, group, limit, cursor) {
  const prefix = linkPrefix + (group ? group + MEMBER_SEPARATOR : "");
  const page = await store.list({ prefix, limit, cursor: cursor || undefined, paginate: false, consistency: "strong" });
  const keys = page.blobs.filter(item => group !== "" || !item.key.includes(MEMBER_SEPARATOR));
  const rows = await mapLimit(keys, READ_CONCURRENCY, item => listedJSON(store, item));
  return { rows, examined: page.blobs.length, cursor: page.cursor };
}

// Domain activation is rare; inspect mappings in bounded batches and stop on a match.
export async function hasLinkMatching(store, predicate) {
  let cursor;
  do {
    const page = await readMappingPage(store, null, READ_CONCURRENCY, cursor);
    if (page.rows.some(link => link?.url && predicate(link))) return true;
    if (page.cursor && page.cursor === cursor) throw new Error("Storage cursor did not advance");
    cursor = page.cursor;
  } while (cursor);
  return false;
}

export async function getRecord(store, code, consistency = "strong") {
  // Reject junk paths (scanners, favicon.ico, ...) without touching storage.
  if (!isLinkPath(code)) return null;
  return asObject(await store.get(recordKey(code), { type: "json", consistency }));
}

export async function saveNewRecord(store, record) {
  if (await writeIfNew(store, recordKey(record.code), record)) return true;
  const saved = await getRecord(store, record.code);
  return saved?.id === record.id;
}

export async function saveRecord(store, record) {
  await store.setJSON(recordKey(record.code), record);
}

async function legacyCounter(store, code) {
  const value = asObject(await store.get(visitsKey(code), { type: "json", consistency: "strong" }));
  return { count: Number(value?.count) || 0, at: value?.at || null };
}

// The source remains authoritative until the route switch commits. Neither a
// rename nor a group upgrade is a visit. Do not fabricate a new timestamp.
export async function stageLinkMove(store, from, record) {
  // Read before staging. After publication an interrupted upgrade must leave
  // home readable and retryable by the same identity until the root switches.
  const counter = await legacyCounter(store, from);
  const to = record.code;
  if (!await writeIfNew(store, recordKey(to), record)) {
    // Resume only our own interrupted move, using the latest source fields.
    const target = await getRecord(store, to);
    if (!target?.url || linkId(target) !== record.id) return false;
    await saveRecord(store, record);
  }
  if (counter.count || counter.at) await store.setJSON(visitsKey(to), counter);
  else if (await store.get(visitsKey(to), { type: "json", consistency: "strong" })) await store.delete(visitsKey(to));
  return true;
}

function combineCounts(left, right) {
  const at = [left?.at, right?.at].filter(Boolean).sort().at(-1) || null;
  return { count: (Number(left?.count) || 0) + (Number(right?.count) || 0), at };
}

async function loadShardTotals(store, records, concurrency = READ_CONCURRENCY) {
  const ids = [...new Set(records.filter(row => row?.url).map(linkId))];
  const batches = await mapLimit(ids, concurrency, async id => {
    const { blobs = [] } = await store.list({ prefix: shardPrefix(id), consistency: "strong" });
    return blobs.map(blob => ({ id, blob }));
  });
  const totals = new Map();
  await mapLimit(batches.flat(), concurrency, async ({ id, blob }) => {
    const shard = await listedJSON(store, blob);
    totals.set(id, combineCounts(totals.get(id), shard));
  });
  return totals;
}

function mergeVisits(record, counter) {
  return { ...record, visits: (Number(record.visits) || 0) + counter.count, lastVisitAt: counter.at };
}

export async function withVisitCount(store, record) {
  const [legacy, shards] = await Promise.all([legacyCounter(store, record.code), loadShardTotals(store, [record])]);
  return mergeVisits(record, combineCounts(legacy, shards.get(linkId(record))));
}

export async function withVisitCounts(store, records) {
  const lane = Math.floor(READ_CONCURRENCY / 2);
  const [shards, bases] = await Promise.all([
    loadShardTotals(store, records, lane),
    mapLimit(records, lane, record => legacyCounter(store, record.code).catch(() => null)),
  ]);
  return records.map((record, index) => {
    const counter = combineCounts(bases[index], shards.get(linkId(record)));
    return mergeVisits(record, counter);
  });
}

export async function listGroups(store, allowedGroups) {
  const names = allowedGroups ?? (await listKeys(store, groupPrefix)).map(key => key.slice(groupPrefix.length, -5));
  const roots = await mapLimit(names, READ_CONCURRENCY, name => getRecord(store, name));
  return roots.filter(row => row?.kind === "group").sort((a, b) => a.code.localeCompare(b.code));
}

export async function getApiKey(store, id) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(id))) return null;
  return asObject(await store.get(apiKeyKey(id), { type: "json", consistency: "strong" }));
}

export async function saveNewApiKey(store, record) {
  if (await writeIfNew(store, apiKeyKey(record.id), record)) return true;
  if (record.source === "device") return false;
  const saved = await getApiKey(store, record.id);
  return saved?.hash === record.hash && saved.owner === record.owner;
}

export async function saveApiKey(store, record) {
  await store.setJSON(apiKeyKey(record.id), record);
}

export async function listApiKeys(store, owner, { includeUsage = true, id = null } = {}) {
  const keys = id === null ? await listKeys(store, apiKeyPrefix) : [id];
  const records = await mapLimit(keys, READ_CONCURRENCY, async (key) => {
    const record = id === null
      ? asObject(await store.get(key, { type: "json", consistency: "strong" }))
      : await getApiKey(store, id);
    if (!record || (owner !== undefined && (record.owner ?? "admin") !== owner)) return null;
    if (!includeUsage) return record;
    // Usage is best-effort display data.
    const usage = asObject(await store.get(usageKey(record.id), { type: "json", consistency: "strong" }).catch(() => null));
    return { ...record, lastUsedAt: usage?.at || record.lastUsedAt || null };
  });
  return records.filter(Boolean).sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
}
