import { apiJson, apiOptions, requireApiKey } from "../../../_api.js";
import { linkCollection } from "../../../_links.js";

const handlers = linkCollection(requireApiKey, apiJson);
export const onRequestOptions = apiOptions;
export const onRequestGet = handlers.list;
export const onRequestPost = handlers.create;
