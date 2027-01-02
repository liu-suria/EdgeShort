import { writeIfNew } from "./_blob.js";
import { listedJSON } from "./_listed-json.js";
import { asObject, mapLimit, READ_CONCURRENCY } from "./_store.js";

const apiKeyPrefix = "api-keys/";
const apiKeyKey = id => apiKeyPrefix + id + ".json";
export const usageKey = (id) => `api-key-usage/${id}.json`;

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

// Legacy scans and management listings reuse only strong LIST + ETag matches.
// Tokens with embedded ids go straight to getApiKey. Member grants stay live.
export async function readApiKeys(store) {
  const { blobs = [] } = await store.list({ prefix: apiKeyPrefix, consistency: "strong" });
  return mapLimit(blobs, READ_CONCURRENCY, blob => listedJSON(store, blob));
}

export const newestFirst = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

export async function listApiKeys(store, owner, { includeUsage = true, id = null } = {}) {
  const rows = id === null ? await readApiKeys(store) : [await getApiKey(store, id)];
  const records = rows.filter(row => asObject(row) && (owner === undefined || (row.owner ?? "admin") === owner));
  records.sort(newestFirst);
  if (!includeUsage) return records;
  return mapLimit(records, READ_CONCURRENCY, async record => {
    // Usage is best-effort display data.
    const usage = await store.get(usageKey(record.id), { type: "json", consistency: "strong" }).catch(() => null);
    return { ...record, lastUsedAt: asObject(usage)?.at || record.lastUsedAt || null };
  });
}
