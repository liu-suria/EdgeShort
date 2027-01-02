import { matchesSearch, searchTerm } from "../link-query.js";
import { HttpError, hashSecret } from "./_lib.js";
import { isExpired } from "./_link-model.js";
import { domainRegistry, withVisitCounts, listGroups, readMappingPage } from "./_storage.js";
import { indexDomains, publishedGroup, publishedLink } from "./_publication.js";
import { LruMap } from "./_lru.js";

const scopeHashes = /* @__PURE__ */ new LruMap(32);
async function queryHash(scopes, needle, status) {
  const key = JSON.stringify([scopes, needle, status]);
  const hit = scopeHashes.get(key);
  if (hit) return hit;
  const hash = await hashSecret(key);
  if (key.length <= 4096) scopeHashes.set(key, hash);
  return hash;
}

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 500;
export const MAX_OFFSET = 1_000_000;

function numberParam(params, name, fallback, min, max) {
  if (!params.has(name)) return fallback;
  const n = Number(params.get(name));
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new HttpError(422, "Invalid " + name);
  return n;
}

function resume(token, scope, count) {
  if (!token) return { i: 0, marker: "" };
  try {
    const [signature, i, marker] = JSON.parse(atob(token));
    if (signature === scope && Number.isInteger(i) && i >= 0 && i < count && typeof marker === "string") return { i, marker };
  } catch { /* invalid cursor */ }
  throw new HttpError(422, "Cursor does not match this query; start a new page");
}

// The SDK applies prefix and native continuation before downloading object bodies.
// Only the selected rows have visit counters hydrated. An explicit offset asks for
// the exact total and consequently scans the rest of the authorized mappings.
export async function listLinks(store, params, origin = "", { includeGroups = false, user } = {}) {
  const allowedGroups = !user || user.role === "admin" ? undefined : user.groups ?? [];
  const limit = numberParam(params, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);
  const offset = numberParam(params, "offset", 0, 0, MAX_OFFSET);
  const exact = params.has("offset");
  if (exact && params.has("cursor")) throw new HttpError(422, "Use cursor or offset");
  const group = params.get("group");
  if (group !== null && allowedGroups && !allowedGroups.includes(group)) throw new HttpError(403, "Group not allowed");
  const needle = searchTerm(params.get("q"));
  const status = params.get("status");
  if (status && !["active", "expired"].includes(status)) throw new HttpError(422, "Invalid status");
  const scopes = group !== null ? [group] : allowedGroups ? [...allowedGroups].sort() : [null];
  const cursor = params.get("cursor");
  const scope = cursor ? await queryHash(scopes, needle, status) : null;
  let { i, marker } = resume(cursor, scope, scopes.length);
  let examined = 0, matched = 0;
  const records = [];
  const budget = Math.max(200, limit * 2);
  async function readMappings() {
    while (i < scopes.length && (exact || (records.length < limit && examined < budget))) {
      const name = scopes[i];
      // Exact totals must exhaust the scope. Fill a native Blob page, while
      // cursor requests must stop at a resumable SDK boundary.
      const size = exact ? 1000 : Math.min(64, limit - records.length, budget - examined);
      const page = await readMappingPage(store, name, size, marker);
      examined += page.examined;
      for (const record of page.rows) {
        if (!record?.url) continue;
        if (!matchesSearch(needle, record.code, record)) continue;
        if (status && (status === "expired") !== isExpired(record)) continue;
        if (matched++ >= offset && records.length < limit) records.push(record);
      }
      if (page.cursor) {
        if (marker === page.cursor) throw new Error("Storage cursor did not advance");
        marker = page.cursor;
      } else { i++; marker = ""; }
    }
  }
  // Only counters depend on the selected page. Start them while a large
  // group directory is still loading, and overlap the registry read as well.
  const mappings = readMappings();
  const directory = includeGroups ? listGroups(store, allowedGroups) : [];
  const [hydrated, groupRows, rows] = await Promise.all([
    mappings.then(() => withVisitCounts(store, records)),
    directory,
    Promise.all([mappings, directory]).then(([, rows]) =>
      rows.length || records.some(record => record.code.includes("/")) ? domainRegistry(store) : []),
  ]);
  const domains = indexDomains(rows);
  const links = hydrated.map(record => publishedLink(record, domains, origin));
  const groups = includeGroups ? groupRows.map(row =>
    publishedGroup(row, domains, origin, allowedGroups === undefined)) : undefined;
  const more = i < scopes.length;
  const nextCursor = more ? btoa(JSON.stringify([scope ?? await queryHash(scopes, needle, status), i, marker])) : null;
  return { links, groups, limit, offset, total: exact || (!more && !cursor) ? matched : null,
    nextCursor, hasMore: exact ? offset + links.length < matched : more };
}
