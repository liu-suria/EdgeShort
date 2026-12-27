import { getInstallation } from "../../../edge-functions/_installation.js";
import { authenticate } from "../../_password.js";
import { clientIp, errorResponse, json, readJson } from "../../../edge-functions/_lib.js";
import { createSession, sessionCookie } from "../../../edge-functions/_session.js";
import { getLinkStore } from "../../../edge-functions/_storage.js";
import { clearLoginFailures, loginGate, recordLoginFailure } from "../../_ratelimit.js";

export async function onRequestPost(context) {
  try {
    const { username = "admin", password } = await readJson(context.request);
    const store = getLinkStore();
    const [config, gate] = await Promise.all([getInstallation(store), loginGate(store, clientIp(context.request))]);
    if (!config) return json({ error: "请先完成首次配置", needsSetup: true }, 409);
    if (!gate.allowed) {
      return json({ error: "Too many failed attempts. Please try again later." }, 429, { "Retry-After": String(gate.retryAfter) });
    }
    const identity = await authenticate(store, config, username, password);
    if (!identity) {
      await recordLoginFailure(store, gate);
      return json({ error: "Incorrect password" }, 401);
    }
    await clearLoginFailures(store, gate);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(await createSession(config.sessionSecret, identity.username, identity.version)) });
  } catch (error) {
    return errorResponse(error, json, "Unable to sign in");
  }
}
