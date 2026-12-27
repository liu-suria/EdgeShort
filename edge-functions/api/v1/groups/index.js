import { apiJson, requireApiKey } from "../../../_api.js";
import { groupCollection } from "../../../_groups.js";

const handlers = groupCollection(requireApiKey, apiJson);
export { apiOptions as onRequestOptions } from "../../../_api.js";
export const onRequestGet = handlers.list;
export const onRequestPost = handlers.create;
