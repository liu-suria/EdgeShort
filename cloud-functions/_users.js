import { withLocks, writeIfNew } from "../edge-functions/_blob.js";
import { isMemberName, publicAccount, readAccount, requireAdmin, requireAuth } from "../edge-functions/_accounts.js";
import { getInstallation } from "../edge-functions/_installation.js";
import { isGroupName } from "../edge-functions/_link-model.js";
import { errorResponse, HttpError, json } from "../edge-functions/_lib.js";
import { getLinkStore, getRecord, mapLimit, READ_CONCURRENCY, userKey, userPrefix } from "../edge-functions/_storage.js";
import { passwordRecord } from "./_password.js";

export function adminOnly(run) {
  return async context => {
    const auth = await requireAuth(context);
    if (auth.response) return auth.response;
    try {
      requireAdmin(auth.user);
      return await run(getLinkStore(), context);
    } catch (error) { return errorResponse(error, json, "Unable to manage users"); }
  };
}

async function validatedGroups(store, groups) {
  if (!Array.isArray(groups) || !groups.every(isGroupName)) throw new HttpError(422, "分组列表无效");
  const unique = [...new Set(groups)].sort();
  const records = await mapLimit(unique, READ_CONCURRENCY, name => getRecord(store, name));
  if (records.some(row => row?.kind !== "group")) throw new HttpError(422, "只能授权已有分组");
  return unique;
}

export async function createAccount(store, { username, password, groups = [] }) {
  if (!isMemberName(username)) throw new HttpError(422, "账号须以小写字母开头，可含小写字母、数字、下划线或连字符；admin 为保留账号");
  if (typeof password !== "string" || !password) throw new HttpError(422, "密码不能为空");
  if ((await getInstallation(store))?.username === username) throw new HttpError(409, "账号已存在");
  const row = { username, groups: await validatedGroups(store, groups), enabled: true, revision: 1, version: 1,
    ...await passwordRecord(password) };
  if (!await writeIfNew(store, userKey(username), row)) throw new HttpError(409, "账号已存在");
  return publicAccount(row);
}

export async function listAccounts(store) {
  const { blobs } = await store.list({ prefix: userPrefix, consistency: "strong" });
  const rows = await mapLimit(blobs, READ_CONCURRENCY, ({ key }) => store.get(key, { type: "json", consistency: "strong" }));
  return rows.filter(Boolean).map(publicAccount).sort((a, b) => a.username.localeCompare(b.username));
}

export async function updateAccount(store, name, body) {
  if (!isMemberName(name)) throw new HttpError(404, "账号不存在");
  const key = "account-locks/" + name + ".json";
  return withLocks(store, [key], "账号正在更新，请重试", async () => {
    const row = await readAccount(store, name);
    if (!row) throw new HttpError(404, "账号不存在");
    if (body.revision !== undefined && body.revision !== row.revision) throw new HttpError(409, "授权已变更，请重新打开账号");
    if (body.groups === undefined && body.enabled === undefined) throw new HttpError(422, "请指定分组或账号状态");
    if (body.groups !== undefined) row.groups = await validatedGroups(store, body.groups);
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") throw new HttpError(422, "账号状态无效");
      if (row.enabled !== body.enabled) row.version++;
      row.enabled = body.enabled;
    }
    row.revision++;
    await store.setJSON(userKey(name), row);
    return publicAccount(row);
  });
}
