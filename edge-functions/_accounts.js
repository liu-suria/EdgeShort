import { isGroupName } from "./_link-model.js";
import { getInstallation } from "./_installation.js";
import { HttpError, isAccountName, json, logFailure } from "./_lib.js";
import { sessionIdentity } from "./_session.js";
import { getLinkStore, userKey } from "./_storage.js";

const admin = Object.freeze({ username: "admin", role: "admin" });
export const isMemberName = value => isAccountName(value) && value !== "admin";
const strong = { type: "json", consistency: "strong" };

export async function readAccount(store, username) {
  return isMemberName(username) ? store.get(userKey(username), strong) : null;
}

// Missing grants must never select an unrestricted listing or the root namespace.
export function activeMember(row, username) {
  return row?.enabled === true && row.username === username && Array.isArray(row.groups) && row.groups.every(isGroupName);
}

export function publicAccount(row) {
  return { username: row.username, role: "member", groups: row.groups, enabled: row.enabled, revision: row.revision };
}

export async function liveIdentity(store, username, version) {
  if (username === admin.username) return admin;
  const row = await readAccount(store, username);
  if (!activeMember(row, username) || (version !== undefined && row.version !== version)) return null;
  return publicAccount(row);
}

export async function requireAuth(context, installation) {
  try {
    const config = installation ?? await getInstallation(getLinkStore());
    if (!config) return { response: json({ error: "请先创建管理员" }, 401), needsSetup: true };
    const identity = await sessionIdentity(context.request, config.sessionSecret);
    const user = identity && await liveIdentity(getLinkStore(), identity.username, identity.version);
    if (user?.role === "admin") return { user: { ...user, username: config.username, owner: "admin" } };
    return user ? { user } : { response: json({ error: "请重新登录" }, 401) };
  } catch (error) {
    logFailure("session validation failed", error);
    return { response: json({ error: "Authentication temporarily unavailable" }, 503) };
  }
}

export function requireGroupAccess(user, group) {
  if (user.role !== "admin" && !user.groups.includes(group)) throw new HttpError(403, "无权管理该分组或根路径");
}

export function requireAdmin(user) {
  if (user.role !== "admin") throw new HttpError(403, "需要站点管理员权限");
}
