import { isObject } from "./_lib.js";
import { LruMap } from "./_lru.js";

// A fresh strong LIST selects mapping, visit-shard and legacy API key bodies by
// key + strong ETag. This per-store LRU never supplies permissions or redirects.
// Flat records are frozen and copied on read. Nested values stay serialized
// and are parsed afresh so no caller receives mutable references into the cache.
const stores = new WeakMap();
const MAX_ENTRIES = 8192;
const MAX_CHARS = 3 * 1024 * 1024;

// COS returns quoted ETags in response headers and may XML-escape the
// quotes in a listing. Unknown, empty and weak validators bypass reuse.
function validator(tag) {
  if (typeof tag !== "string") return;
  const match = /^(?:"([a-f\d]{32,64})"|&quot;([a-f\d]{32,64})&quot;|([a-f\d]{32,64}))$/i.exec(tag);
  return match && (match[1] || match[2] || match[3]);
}

export async function listedJSON(store, { key, etag }) {
  const version = validator(etag);
  if (!version || !store.getWithHeaders) return store.get(key, { type: "json", consistency: "strong" });
  let cache = stores.get(store);
  if (!cache) {
    cache = { bodies: new LruMap(Infinity), chars: 0 };
    stores.set(store, cache);
  }
  const { bodies } = cache;
  const hit = bodies.get(key);
  if (hit?.version === version) return typeof hit.data === "string" ? JSON.parse(hit.data) : { ...hit.data };

  const response = await store.getWithHeaders(key, { consistency: "strong" });
  if (!response) return null;
  const { body, headers } = response;
  const value = JSON.parse(body);
  // LIST and GET can straddle an edit. Never label the new body with the
  // earlier version. A delayed old GET also cannot satisfy a newer LIST.
  if (validator(headers.etag) === version && body.length <= MAX_CHARS) {
    const flat = isObject(value) && !Object.values(value).some(item => item && typeof item === "object");
    const entry = { version, length: body.length, data: flat ? Object.freeze(value) : body };
    cache.chars -= bodies.get(key)?.length ?? 0;
    bodies.set(key, entry);
    cache.chars += entry.length;
    while (bodies.size > MAX_ENTRIES || cache.chars > MAX_CHARS) {
      const [oldest, removed] = bodies.entries().next().value;
      cache.chars -= removed.length;
      bodies.delete(oldest);
    }
    if (flat) return { ...value };
  }
  return value;
}
