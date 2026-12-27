import { adminOnly, createAccount, listAccounts } from "../../_users.js";
import { json, readJson } from "../../../edge-functions/_lib.js";

export const onRequestGet = adminOnly(async store => json({ users: await listAccounts(store) }));
export const onRequestPost = adminOnly(async (store, context) =>
  json({ user: await createAccount(store, await readJson(context.request)) }, 201));
