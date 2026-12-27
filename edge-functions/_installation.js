import { writeIfNew } from "./_blob.js";
import { HttpError, toBase64Url } from "./_lib.js";

const configKey = "system/installation.json";
const bootstrapKey = "system/bootstrap.json";
const setupKey = code => "setup/" + code + ".json";
const strong = { type: "json", consistency: "strong" };
const randomSecret = bytes => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

export function getInstallation(store) {
  return store.get(configKey, strong);
}

// The proof can be read from the private Blob key name in the Makers console.
// Public HTTP responses only report whether setup is needed.
export async function prepareSetup(store) {
  let bootstrap = await store.get(bootstrapKey, strong);
  if (!bootstrap) {
    const candidate = { code: randomSecret(24) };
    if (await writeIfNew(store, bootstrapKey, candidate)) bootstrap = candidate;
    else bootstrap = await store.get(bootstrapKey, strong);
  }
  if (!bootstrap) throw new HttpError(409, "初始化状态已变更，请刷新");
  await writeIfNew(store, setupKey(bootstrap.code), { purpose: "initial administrator" });
  return bootstrap.code;
}

export async function commitInstallation(store, code, username, credentials) {
  const config = { username, ...credentials, sessionSecret: randomSecret(32) };
  if (!await writeIfNew(store, configKey, config)) throw new HttpError(409, "管理员已创建，请登录");
  await Promise.allSettled([store.delete(bootstrapKey), store.delete(setupKey(code))]);
  return config;
}
