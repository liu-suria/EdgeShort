import { requireAuth } from "../../_accounts.js";
import { json } from "../../_lib.js";
import { linkItem } from "../../_links.js";

const handlers = linkItem(requireAuth, json);
export const onRequestGet = handlers.get;
export const onRequestPatch = handlers.update;
export const onRequestDelete = handlers.remove;
