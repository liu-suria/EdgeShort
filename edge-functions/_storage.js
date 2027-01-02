import { MEMBER_SEPARATOR } from "../link-query.js";
import { listedJSON } from "./_listed-json.js";
import { writeIfNew } from "./_blob.js";
import { linkId } from "./_link-model.js";
import { getRecord, linkPrefix, mapLimit, READ_CONCURRENCY, recordKey } from "./_store.js";
import { legacyCounter, visitsKey } from "./_visit-counts.js";

export { domainRegistry, domainRegistryKey, getLinkStore, getRecord, mapLimit, READ_CONCURRENCY, recordKey,
  setStoreFactory, rateKey, userKey, userPrefix } from "./_store.js";
export { visitsKey, withVisitCount, withVisitCounts } from "./_visit-counts.js";
export { getApiKey, listApiKeys, saveApiKey, saveNewApiKey, usageKey } from "./_key-store.js";

const groupPrefix = "group-names/";
export const groupIndexKey = name => groupPrefix + name + ".json";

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

export async function saveNewRecord(store, record) {
  if (await writeIfNew(store, recordKey(record.code), record)) return true;
  const saved = await getRecord(store, record.code);
  return saved?.id === record.id;
}

export async function saveRecord(store, record) {
  await store.setJSON(recordKey(record.code), record);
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

export async function listGroups(store, allowedGroups) {
  let names = allowedGroups;
  if (names == null) {
    const { blobs = [] } = await store.list({ prefix: groupPrefix, consistency: "strong" });
    names = blobs.map(({ key }) => key.slice(groupPrefix.length, -5));
  }
  const roots = await mapLimit(names, READ_CONCURRENCY, name => getRecord(store, name));
  return roots.filter(row => row?.kind === "group").sort((a, b) => a.code.localeCompare(b.code));
}
