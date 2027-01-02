import { pathFile } from "../link-query.js";
import { isLinkPath } from "./_link-model.js";
import { getStore } from "@edgeone/pages-blob";

export const READ_CONCURRENCY = 25;
export const strong = { type: "json", consistency: "strong" };

let factory = () => getStore("edgeshort-links");
let instance;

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

export const linkPrefix = "links/";
export const recordKey = code => linkPrefix + pathFile(code);
export const userPrefix = "users/";
export const userKey = name => userPrefix + name + ".json";
export const ratePrefix = "ratelimit/";
export const rateKey = id => ratePrefix + id + ".json";

export const domainRegistryKey = "domains/registry.json";

export const domainRegistry = async store => await store.get(domainRegistryKey, strong) ?? [];

export const asObject = (value) => (value && typeof value === "object" ? value : null);

export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }));
  return results;
}

export async function getRecord(store, code, consistency = "strong") {
  // Reject junk paths (scanners, favicon.ico, ...) without touching storage.
  if (!isLinkPath(code)) return null;
  return asObject(await store.get(recordKey(code), { type: "json", consistency }));
}
