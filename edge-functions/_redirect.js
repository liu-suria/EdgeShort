import { LruMap } from "./_lru.js";
import { isGroupName, linkId, linkPath } from "./_link-model.js";
import { getRecord } from "./_store.js";

// Hot-path state lives in module scope, so it is shared by every request that
// lands on the same warm edge instance.
const CACHE_MAX = 500;
const ROOT_KIND_TTL_MS = 60_000;
const rootKinds = new LruMap(CACHE_MAX);
const CACHE_TTL_MS = 30_000;
const EDGE_CACHE_NAME = "edgeshort-permanent-v2";
const ROUTE_CACHE_NAME = "edgeshort-root-routing-v2";
const EDGE_TTL_SECONDS = 24 * 60 * 60;

// Use the same GET key for every query string and every caller on this origin.
const edgeKey = (origin, code) => new Request(new URL("/" + code, origin).href);

let provider, handles;
async function openEdgeCache(name = EDGE_CACHE_NAME) {
  const caches = globalThis.caches;
  if (provider !== caches) {
    provider = caches;
    handles = {};
  }
  if (!caches) return null;
  // Only share completed opens. A cancelled request can leave its promise pending.
  const current = handles;
  if (current[name]) return current[name];
  try {
    const handle = await caches.open(name);
    if (!handle) return null;
    return current[name] ??= { name, handle };
  } catch {
    return null;
  }
}

function discard(edge) {
  // A delayed failure must not discard a replacement or another provider's handle.
  if (handles?.[edge.name] === edge) delete handles[edge.name];
}

async function deleteEntry(key, name) {
  const edge = await openEdgeCache(name);
  if (!edge) return;
  try { await edge.handle.delete(key); }
  catch { discard(edge); }
}

const cache = new LruMap(CACHE_MAX);
let epoch = 0;

// Also bumps `epoch`, so a read that started before the edit cannot re-cache
// the stale record when it returns afterwards.
export async function invalidate(code, origin) {
  epoch += 1;
  cache.delete(code);
  rootKinds.delete(code);
  if (origin && globalThis.caches) {
    try {
      const key = edgeKey(origin, code);
      await Promise.all([deleteEntry(key), isGroupName(code) && deleteEntry(key, ROUTE_CACHE_NAME)]);
    } catch {
      // Node-local eviction is best effort. Other nodes age out independently.
    }
  }
}

export function resetRedirectState() {
  provider = handles = undefined;
  cache.clear();
  rootKinds.clear();
  epoch++;
}

// If invalidation overtakes a pending put, drop the stale entry after it lands.
async function cacheResponse(edge, key, value, seconds, generation) {
  if (handles?.[edge.name] !== edge) return;
  try {
    await edge.handle.put(key, new Response(JSON.stringify(value), { headers: { "Cache-Control": `public, max-age=${seconds}` } }));
    if (generation !== epoch) await edge.handle.delete(key);
  } catch { discard(edge); }
}

// Recheck ownership within a minute even when an old root redirect has a 24h cache.
export async function lookupRoot(store, code, origin, waitUntil) {
  const hit = rootKinds.get(code);
  if (hit && Date.now() < hit.until) return hit;
  const generation = epoch;
  const edge = await openEdgeCache(ROUTE_CACHE_NAME);
  const key = edge && edgeKey(origin, code);
  let entry;
  if (edge) {
    try {
      const cached = await edge.handle.match(key);
      const value = cached && await cached.json();
      if (value?.until > Date.now() && generation === epoch) entry = value;
    } catch {
      discard(edge);
    }
  }
  let record;
  if (!entry) {
    const until = Date.now() + ROOT_KIND_TTL_MS;
    record = await getRecord(store, code);
    const group = record?.kind === "group";
    const path = group && record.defaultCode && linkPath(code, record.defaultCode);
    const member = path ? await getRecord(store, path) : null;
    // Legacy defaults use the same path-based identity as the member's first edit.
    const link = member && linkId(member) === linkId({ id: record.defaultId, code: path })
      ? { id: member.id, code: member.code, url: member.url, expiresAt: member.expiresAt } : null;
    entry = { until, group, link, expiresAt: group ? record.expiresAt : null };
    if (record && edge && generation === epoch) {
      const write = cacheResponse(edge, key, entry, ROOT_KIND_TTL_MS / 1000, generation);
      if (waitUntil) waitUntil(write);
      else await write;
    }
  }
  if (generation === epoch && record !== null) {
    rootKinds.set(code, entry);
  }
  return { ...entry, record, generation };
}

function agrees(root, link) {
  if (root?.record === undefined || root.generation !== epoch) return true;
  const current = root.record;
  return current?.url === link.url && linkId(current) === linkId(link) &&
    (current.expiresAt ?? null) === (link.expiresAt ?? null);
}

export async function lookupLink(store, code, origin, waitUntil, root) {
  const hit = cache.get(code);
  if (hit && !agrees(root, hit.link)) cache.delete(code);
  else if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { link: hit.link, source: "instance" };

  const startedAt = epoch;
  const edge = await openEdgeCache();
  const key = edge && edgeKey(origin, code);
  if (edge) {
    try {
      const cached = await edge.handle.match(key);
      if (cached?.status === 200 && startedAt === epoch) {
        const link = await cached.json();
        if (link?.url && link.code === code && startedAt === epoch) {
          if (agrees(root, link)) return { link, source: "edge" };
          // Only permanent replacements overwrite this key. Evict the old
          // target before another isolate can reuse it with a warm route.
          if (!root.record?.url || root.record.expiresAt) await edge.handle.delete(key);
        }
      }
    } catch {
      discard(edge);
    }
  }

  // A root read can straddle an edit. Never promote its old snapshot into a new cache generation.
  const hasSnapshot = root?.record !== undefined;
  const link = hasSnapshot && root.generation === epoch
    ? root.record
    : await getRecord(store, code, edge || hasSnapshot ? "strong" : "eventual");
  if (link?.url && startedAt === epoch) {
    cache.set(code, { link, at: Date.now() });
    if (edge && !link.expiresAt) {
      const write = cacheResponse(edge, key, { id: link.id, code, url: link.url }, EDGE_TTL_SECONDS, startedAt);
      if (waitUntil) waitUntil(write);
      else await write;
    }
  }
  return { link, source: "miss" };
}
