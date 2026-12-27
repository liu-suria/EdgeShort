import { withLocks } from "./_blob.js";
import { isCodeShape } from "./_link-model.js";

// Blob offers create-if-absent, but no compare-and-swap or multi-key transaction.
// Serialize administrative changes to the same first path segment across isolates.
export function withRouteLocks(store, names, run) {
  const keys = [...new Set(names.filter(isCodeShape))].sort().map(name => "route-locks/" + name + ".json");
  return withLocks(store, keys, "Another change is in progress for this path", run, () => new Date().toISOString());
}
