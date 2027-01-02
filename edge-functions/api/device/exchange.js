import { deviceHandler, exchange } from "../../_pairing.js";

export const onRequestPost = deviceHandler(exchange);
