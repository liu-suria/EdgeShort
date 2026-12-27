import { passwordRecord } from "../../_password.js";
import { commitInstallation, getInstallation, prepareSetup } from "../../../edge-functions/_installation.js";
import { createSession, sessionCookie } from "../../../edge-functions/_session.js";
import { errorResponse, HttpError, isAccountName, json, readJson, timingSafeEqual } from "../../../edge-functions/_lib.js";
import { getLinkStore, userKey } from "../../../edge-functions/_storage.js";

export async function initialize(store, context, { username, password, setupCode }) {
  if (await getInstallation(store)) throw new HttpError(409, "管理员已创建，请登录");
  if (!isAccountName(username)) throw new HttpError(422, "账号须以小写字母开头，可含小写字母、数字、下划线或连字符");
  if (typeof password !== "string" || !password) throw new HttpError(422, "密码不能为空");
  const code = await prepareSetup(store);
  // trustedLocalSetup is injected only by the loopback review server.
  if (!context.trustedLocalSetup && !timingSafeEqual(setupCode, code)) throw new HttpError(403, "首次设置码无效");
  if (await store.get(userKey(username), { type: "json", consistency: "strong" })) throw new HttpError(409, "账号已存在");
  return commitInstallation(store, code, username, await passwordRecord(password));
}

export async function onRequestPost(context) {
  try {
    const config = await initialize(getLinkStore(), context, await readJson(context.request));
    const cookie = sessionCookie(await createSession(config.sessionSecret, "admin"));
    return json({ ok: true }, 201, { "Set-Cookie": cookie });
  } catch (error) { return errorResponse(error, json, "无法完成首次配置"); }
}
