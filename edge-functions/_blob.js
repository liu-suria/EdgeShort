import { HttpError } from "./_lib.js";

// Only a failed precondition means "occupied". Propagate service failures.
export async function writeIfNew(store, key, value) {
  try {
    await store.setJSON(key, value, { onlyIfNew: true });
    return true;
  } catch (error) {
    if (error?.code !== "PRECONDITION_FAILED") throw error;
    return false;
  }
}

// Acquire in caller-defined order. A partial acquisition owns only its prefix.
export async function withLocks(store, keys, busy, run, timestamp = Date.now) {
  const acquired = [];
  try {
    for (const key of keys) {
      if (!await writeIfNew(store, key, { since: timestamp() })) throw new HttpError(409, busy);
      acquired.push(key);
    }
    return await run();
  } finally {
    await Promise.all(acquired.map(key => store.delete(key)));
  }
}
