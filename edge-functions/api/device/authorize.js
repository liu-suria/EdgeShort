import { deviceHandler, authorize } from "../../_pairing.js";

export const onRequestPost = deviceHandler(authorize);
