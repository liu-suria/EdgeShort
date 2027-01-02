import { deviceHandler, start } from "../../_pairing.js";

export const onRequestPost = deviceHandler(start);
