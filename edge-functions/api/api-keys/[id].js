import { getLinkStore } from "../../_store.js";
import { keyOwner } from "../../_api-keys.js";
import { requireAuth } from "../../_accounts.js";
import { errorResponse, json } from "../../_lib.js";
import { getApiKey, saveApiKey } from "../../_key-store.js";

export async function onRequestDelete(context) {
  const auth = await requireAuth(context);
  if (auth.response) return auth.response;
  try {
    const store = getLinkStore();
    const key = await getApiKey(store, context.params?.id);
    if (!key || (key.owner ?? "admin") !== keyOwner(auth.user)) return json({ error: "API key not found" }, 404);
    // Retain a revoked record so an audit trail remains visible in the admin.
    await saveApiKey(store, { ...key, revokedAt: new Date().toISOString() });
    return json(null, 204);
  } catch (error) {
    return errorResponse(error, json, "Unable to revoke API key");
  }
}
