import { requireAuth } from "../../_accounts.js";
import { issueApiKey, keyOwner, publicApiKey } from "../../_api-keys.js";
import { errorResponse, json, readJson } from "../../_lib.js";
import { getLinkStore, listApiKeys } from "../../_storage.js";

export async function onRequestGet(context) {
  const auth = await requireAuth(context);
  if (auth.response) return auth.response;
  try {
    return json({ keys: (await listApiKeys(getLinkStore(), keyOwner(auth.user))).map(publicApiKey) });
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
