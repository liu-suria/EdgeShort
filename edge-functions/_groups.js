import { indexDomains, publishedGroup } from "./_publication.js";
import { requireAdmin, requireGroupAccess } from "./_accounts.js";
import { isCodeShape, isExpired, isGroupName, linkId, linkPath, MAX_EXPIRY_DAYS, normaliseExpiry } from "./_link-model.js";
import { errorResponse, HttpError, makeRecordId, readJson } from "./_lib.js";
import { domainRegistry, getLinkStore, getRecord, groupIndexKey, listGroups, saveRecord, saveNewRecord, stageLinkMove } from "./_storage.js";
import { invalidate } from "./_redirect.js";
import { withRouteLocks } from "./_route-lock.js";

async function requireGroup(store, name) {
  const record = await getRecord(store, name);
  if (record?.kind !== "group") throw new HttpError(404, "Group not found");
  return record;
}

export async function createGroup(store, body, origin) {
  const { name, upgradeRoot = false } = body;
  if (!isGroupName(name) || typeof upgradeRoot !== "boolean") throw new HttpError(422, "Invalid group name or upgradeRoot flag");
  const current = await getRecord(store, name);
  if (current?.kind === "group") {
    if (upgradeRoot && current.upgradedFrom) return publishedGroup(current, [], origin);
    throw new HttpError(409, "Group already exists");
  }
  if (current && !upgradeRoot) throw new HttpError(409, "Root short link already uses this path", {
    reason: "root_exists", url: current.url, id: current.id ?? null, updatedAt: current.updatedAt ?? null,
  });
  if (current && body.expectedRoot && (body.expectedRoot.id !== (current.id ?? null) ||
      body.expectedRoot.updatedAt !== (current.updatedAt ?? null) || body.expectedRoot.url !== current.url)) {
    throw new HttpError(409, "根短链已被修改，请重新确认");
  }
  if (!current && upgradeRoot) throw new HttpError(404, "Root short link not found");
  const group = { kind: "group", code: name, id: makeRecordId(), defaultCode: null, expiresAt: groupExpiry(body.expiresAt) };
  // Index first. Readers verify the authoritative root so an interrupted create
  // cannot publish a phantom group or leave a committed group undiscoverable.
  await store.setJSON(groupIndexKey(name), { name });
  if (current) {
    const member = { ...current, id: linkId(current), code: linkPath(name, "home") };
    if (!await stageLinkMove(store, name, member)) throw new HttpError(409, "The home member already exists");
    await invalidate(member.code, origin);
    Object.assign(group, { defaultCode: "home", defaultId: member.id, upgradedFrom: member.id });
    // Commit the switch last. Until then the original link still resolves.
    await saveRecord(store, group);
  } else if (!await saveNewRecord(store, group)) {
    throw new HttpError(409, "Path already in use");
  }
  await invalidate(name, origin);
  return publishedGroup(group, [], origin);
}

async function updateGroup(store, name, body, origin) {
  const group = await requireGroup(store, name);
  if (!("defaultCode" in body || "expiresAt" in body)) throw new HttpError(422, "Supply defaultCode or expiresAt");
  if ("expiresAt" in body) group.expiresAt = groupExpiry(body.expiresAt);
  if ("defaultCode" in body) {
    const { defaultCode } = body;
    if (defaultCode !== null && !isCodeShape(defaultCode)) throw new HttpError(422, "Supply a member code or null");
    const member = defaultCode && await getRecord(store, linkPath(name, defaultCode));
    if (defaultCode && !member?.url) throw new HttpError(422, "Default must be a member of this group");
    if (isExpired(member)) throw new HttpError(422, "Default member has expired");
    group.defaultCode = defaultCode;
    group.defaultId = member ? linkId(member) : null;
  }
  await saveRecord(store, group);
  await invalidate(name, origin);
  return group;
}

function groupExpiry(input) {
  const expiry = normaliseExpiry(input);
  if (expiry === undefined) throw new HttpError(422, `Supply a future timestamp, 1–${MAX_EXPIRY_DAYS} days, or null`);
  return expiry;
}

function groupGuard(authorise, respond) {
  return (run) => async (context) => {
    const auth = await authorise(context);
    if (auth.response) return auth.response;
    try {
      const name = context.params?.name;
      if (name !== undefined && !isGroupName(name)) throw new HttpError(422, "Invalid group name");
      if (name !== undefined) requireGroupAccess(auth.user, name);
      if (context.request.method === "POST") requireAdmin(auth.user);
      const body = ["POST", "PATCH"].includes(context.request.method) ? await readJson(context.request) : {};
      return await run(getLinkStore(), new URL(context.request.url).origin, name, body, auth.user);
    } catch (error) {
      return errorResponse(error, respond, "Unable to manage group");
    }
  };
}

// MCP only needs list and update. Keep the other handlers out of its bundle.
export function groupList(authorise, respond) {
  return groupGuard(authorise, respond)(async (store, origin, _name, _body, user) => {
    const [groups, rows] = await Promise.all([listGroups(store, user.role === "admin" ? undefined : user.groups), domainRegistry(store)]);
    const domains = indexDomains(rows);
    return respond({ groups: groups.map(row => publishedGroup(row, domains, origin, user.role === "admin")) });
  });
}

export function groupCollection(authorise, respond) {
  const handle = groupGuard(authorise, respond);
  return {
    list: groupList(authorise, respond),
    create: handle(async (store, origin, _, body) => {
      const create = async () => respond({ group: await createGroup(store, body, origin) }, 201);
      // An ordinary create only publishes a new root via an atomic create-if-absent.
      // Converting an existing root moves data across keys and needs the route lock.
      return body.upgradeRoot ? withRouteLocks(store, [body.name], create) : create();
    }),
  };
}

export function groupItem(authorise, respond) {
  const handle = groupGuard(authorise, respond);
  return {
    get: handle(async (store, origin, name, _body, user) => {
      const group = await requireGroup(store, name);
      return respond({ group: publishedGroup(group, await domainRegistry(store), origin, user.role === "admin") });
    }),
    update: groupUpdate(authorise, respond),
  };
}

export function groupUpdate(authorise, respond) {
  return groupGuard(authorise, respond)(async (store, origin, name, body, user) => withRouteLocks(store, [name], async () =>
    respond({ group: publishedGroup(await updateGroup(store, name, body, origin), await domainRegistry(store), origin, user.role === "admin") })));
}
