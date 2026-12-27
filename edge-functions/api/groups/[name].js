import { requireAuth } from "../../_accounts.js";
import { json } from "../../_lib.js";
import { groupItem } from "../../_groups.js";

const handlers = groupItem(requireAuth, json);
export const onRequestGet = handlers.get;
export const onRequestPatch = handlers.update;
