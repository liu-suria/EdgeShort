import { LruMap } from "./_lru.js";
import { liveIdentity } from "./_accounts.js";
import { findKey } from "./_api-keys.js";
import { json, logFailure } from "./_lib.js";
import { getLinkStore } from "./_store.js";
import { usageKey } from "./_key-store.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const USAGE_WRITE_GAP_MS = 10 * 60_000;
const usageByStore = new WeakMap();

export function apiJson(data, status = 200, headers = {}) {
  return json(data, status, { ...CORS_HEADERS, ...headers });
}

export function apiOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

function apiToken(request) {
  const authorization = request.headers.get("Authorization") || "";
  const bearer = authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  return bearer || request.headers.get("X-API-Key") || "";
}

// lastUsedAt goes to its own blob and is throttled, so authenticating never
// rewrites (and can never clobber) the key record itself.
function touchUsage(store, id, context) {
  let lastUsageWrite = usageByStore.get(store);
  if (!lastUsageWrite) {
    lastUsageWrite = new LruMap(200);
    usageByStore.set(store, lastUsageWrite);
  }
  const now = Date.now();
  if (now - (lastUsageWrite.get(id) || 0) < USAGE_WRITE_GAP_MS) return;
  lastUsageWrite.set(id, now);
  const task = store.setJSON(usageKey(id), { at: new Date(now).toISOString() }).catch(() => {});
  context.waitUntil?.(task);
}

function invalidKey() {
  return { response: apiJson({ error: "A valid API key is required" }, 401, { "WWW-Authenticate": "Bearer" }) };
}

export async function requireApiKey(context) {
  const token = apiToken(context.request);
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return invalidKey();
  try {
    const store = getLinkStore();
    const key = await findKey(store, token);
    if (!key) return invalidKey();
    const user = await liveIdentity(store, key.owner === undefined ? "admin" : key.owner);
    if (!user) return { response: apiJson({ error: "Account unavailable" }, 401) };
    touchUsage(store, key.id, context);
    return { store, key, user };
  } catch (error) {
    logFailure("api auth failed", error);
    return { response: apiJson({ error: "API authentication is temporarily unavailable" }, 503) };
  }
}
