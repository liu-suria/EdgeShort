import { writeIfNew } from "../edge-functions/_blob.js";
import { hashSecret } from "../edge-functions/_lib.js";
import { mapLimit, rateKey, ratePrefix, READ_CONCURRENCY, strong } from "../edge-functions/_store.js";

const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;

async function remove(store, keys) {
  await mapLimit(keys, READ_CONCURRENCY, async key => {
    try { await store.delete(key); } catch { /* best effort */ }
  });
}

// Strong LIST counts actual tickets, even after a partial cleanup left holes.
// Keep pre-ticket failures until their original rolling window expires.
export async function loginGate(store, ip) {
  try {
    const id = (await hashSecret(`login:${ip}`)).slice(0, 32);
    const legacyKey = rateKey(id);
    const prefix = ratePrefix + id + "-";
    const [legacy, { blobs }] = await Promise.all([
      store.get(legacyKey, strong),
      store.list({ prefix, consistency: "strong" }),
    ]);
    const now = Date.now();
    const slot = Math.floor(now / WINDOW_MS);
    const claimed = [], expired = [];
    for (const { key } of blobs) {
      const match = /^(\d+)-(\d)\.json$/.exec(key.slice(prefix.length));
      if (!match || +match[2] >= MAX_FAILURES) continue;
      if (+match[1] === slot) claimed.push(key);
      else if (+match[1] < slot) expired.push(key);
    }
    const legacyEnd = Number(legacy?.firstAt) + WINDOW_MS;
    const previous = legacyEnd > now && legacy.count > 0 ? Number(legacy.count) : 0;
    if (legacy && !previous) expired.push(legacyKey);
    if (expired.length) await remove(store, expired);
    if (claimed.length + previous >= MAX_FAILURES) {
      const end = (slot + 1) * WINDOW_MS;
      // A mixed lock expires as soon as either contributing window does.
      let unlock = end;
      if (previous >= MAX_FAILURES) unlock = Math.max(legacyEnd, claimed.length >= MAX_FAILURES ? end : 0);
      else if (claimed.length < MAX_FAILURES) unlock = Math.min(end, legacyEnd);
      return { allowed: false, retryAfter: Math.ceil((unlock - now) / 1000) };
    }
    if (previous) claimed.push(legacyKey);
    return { allowed: true, base: `${id}-${slot}-`, claimed };
  } catch {
    // Limiter storage faults must not prevent authentication.
    return { allowed: true };
  }
}

export async function recordLoginFailure(store, gate) {
  if (!gate.base) return;
  try {
    for (let n = 0; n < MAX_FAILURES; n++) {
      const key = rateKey(gate.base + n);
      if (await writeIfNew(store, key, true)) return;
    }
  } catch { /* best effort */ }
}

export async function clearLoginFailures(store, gate) {
  // Don't clear additional failures that arrived while verifying the password.
  if (gate.claimed) await remove(store, gate.claimed);
}
