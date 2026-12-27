// A fresh strong LIST is mandatory on every request. Its key + strong ETag
// selects a body, never a membership, permission, query result or redirect.
// Store raw JSON so callers cannot mutate another request's snapshot.
const stores = new WeakMap();
const MAX_ENTRIES = 8192;
const MAX_CHARS = 3 * 1024 * 1024;

// COS returns quoted ETags in response headers and may XML-escape the
// quotes in a listing. Unknown, empty and weak validators bypass reuse.
function validator(tag) {
  if (typeof tag !== "string") return;
  return /^(?:"([a-f\d]{32,64})"|&quot;([a-f\d]{32,64})&quot;|([a-f\d]{32,64}))$/i.exec(tag)?.slice(1).find(Boolean);
}

export async function listedJSON(store, { key, etag }) {
  const version = validator(etag);
  if (!version || !store.getWithHeaders) return store.get(key, { type: "json", consistency: "strong" });
  let cache = stores.get(store);
  if (!cache) {
    cache = { bodies: new Map(), chars: 0 };
    stores.set(store, cache);
  }
  const { bodies } = cache;
  const hit = bodies.get(key);
  if (hit?.version === version) return JSON.parse(hit.body);

  const response = await store.getWithHeaders(key, { consistency: "strong" });
  if (!response) return null;
  const { body, headers } = response;
  const value = JSON.parse(body);
  // LIST and GET can straddle an edit. Never label the new body with the
  // earlier version. A delayed old GET also cannot satisfy a newer LIST.
  if (validator(headers.etag) === version && body.length <= MAX_CHARS) {
    cache.chars -= bodies.get(key)?.body.length ?? 0;
    bodies.set(key, { version, body });
    cache.chars += body.length;
    while (bodies.size > MAX_ENTRIES || cache.chars > MAX_CHARS) {
      const oldest = bodies.keys().next().value;
      cache.chars -= bodies.get(oldest).body.length;
      bodies.delete(oldest);
    }
  }
  return value;
}
