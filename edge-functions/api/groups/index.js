import { requireAuth } from "../../_accounts.js";
import { json } from "../../_lib.js";
import { groupCollection } from "../../_groups.js";

const handlers = groupCollection(requireAuth, json);
export const onRequestGet = handlers.list;
export const onRequestPost = handlers.create;
