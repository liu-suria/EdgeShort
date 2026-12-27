import { adminOnly, updateAccount } from "../../_users.js";
import { json, readJson } from "../../../edge-functions/_lib.js";

export const onRequestPatch = adminOnly(async (store, context) =>
  json({ user: await updateAccount(store, context.params.name, await readJson(context.request)) }));
