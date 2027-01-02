import { getLinkStore } from "../../_store.js";
import { requireAuth } from "../../_accounts.js";
import { issueApiKey, keyOwner, publicApiKey } from "../../_api-keys.js";
import { errorResponse, json, readJson } from "../../_lib.js";
import { listApiKeys } from "../../_key-store.js";

export async function onRequestGet(context) {
  const auth = await requireAuth(context);
  if (auth.response) return auth.response;
  try {
    const store = getLinkStore(), owner = keyOwner(auth.user);
    const id = new URL(context.request.url).searchParams.get("id");
    return json({ keys: (await listApiKeys(store, owner, { id })).map(publicApiKey) });
  } catch (error) {
    return errorResponse(error, json, "Unable to load API keys");
  }
}

export async function onRequestPost(context) {
  const auth = await requireAuth(context);
  if (auth.response) return auth.response;
  try {
    const body = await readJson(context.request);
    const key = await issueApiKey(getLinkStore(), keyOwner(auth.user), body.name);
    if (!key) throw new Error("API key id collision");
    return json({ key }, 201);
  } catch (error) {
    return errorResponse(error, json, "Unable to create API key");
  }
}
