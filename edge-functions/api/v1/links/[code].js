import { apiJson, apiOptions, requireApiKey } from "../../../_api.js";
import { linkItem } from "../../../_links.js";

const handlers = linkItem(requireApiKey, apiJson);
export const onRequestOptions = apiOptions;
export const onRequestGet = handlers.get;
export const onRequestPatch = handlers.update;
export const onRequestDelete = handlers.remove;
