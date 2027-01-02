import { hashSecret, timingSafeEqual, toBase64Url } from "./_lib.js";
import { getApiKey, newestFirst, readApiKeys, saveNewApiKey } from "./_key-store.js";

// New keys look like `esk_<16 hex id>.<secret>`; the id lets authentication
// load exactly one record instead of scanning every key.
const API_KEY_FORMAT = /^esk_([0-9a-f]{16})\.[A-Za-z0-9_-]{43}$/;

export function makeApiKeyId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const keyOwner = user => user.owner ?? user.username;

export function publicApiKey(record) {
  return {
    id: record.id,
    name: record.name,
    source: record.source === "device" ? "device" : "manual",
    prefix: record.prefix,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt || null,
    revokedAt: record.revokedAt || null,
  };
}

// Device pairing reserves an id at start. The conditional write is redemption.
export async function issueApiKey(store, owner, name, { deviceId } = {}) {
  const device = deviceId !== undefined;
  const id = device ? deviceId : makeApiKeyId();
  const value = `esk_${id}.${toBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const record = {
    id, owner,
    ...(device ? { source: "device" } : {}),
    name: device ? name : (String(name || "").trim().slice(0, 48) || "Default API key"),
    prefix: value.slice(0, 12),
    hash: await hashSecret(value),
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    revokedAt: null,
  };
  if (!await saveNewApiKey(store, record)) return null;
  return { ...publicApiKey(record), value };
}

function matches(key, hash) {
  return key && !key.revokedAt && timingSafeEqual(key.hash, hash);
}

export async function findKey(store, token) {
  const hash = await hashSecret(token);
  const id = API_KEY_FORMAT.exec(token)?.[1];
  if (id) {
    const key = await getApiKey(store, id);
    return matches(key, hash) ? key : null;
  }
  // Preserve newest-first selection for duplicate legacy hashes without sorting every key.
  let found = null;
  for (const key of await readApiKeys(store)) {
    if (matches(key, hash) && (!found || newestFirst(key, found) < 0)) found = key;
  }
  return found;
}
