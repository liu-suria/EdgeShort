import { brandOrigin, platformOrigin } from "./_domain-names.js";
import { isExpired, splitLinkPath } from "./_link-model.js";

export function indexDomains(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.status !== "active" && row.status !== "pending") continue;
    if (!groups.has(row.group)) groups.set(row.group, { active: null, pending: null });
    groups.get(row.group)[row.status] ??= row;
  }
  return groups;
}

function bindingFor(rows, name, status) {
  if (rows instanceof Map) return rows.get(name)?.[status] ?? null;
  return rows.find(row => row.group === name && row.status === status) ?? null;
}

export function groupDomain(rows, name) {
  return { active: bindingFor(rows, name, "active"), pending: bindingFor(rows, name, "pending") };
}

function addresses(origin, path, binding, suffix) {
  const platformUrl = platformOrigin(origin) + "/" + path;
  const brand = brandOrigin(binding?.hostname, origin);
  const brandUrl = brand ? brand + "/" + suffix : null;
  return { platformUrl, brandUrl, shortUrl: brandUrl ?? platformUrl };
}

export function publishedGroup(record, rows, origin, admin = false) {
  const name = record.code;
  const domain = groupDomain(rows, name);
  return {
    name,
    ...addresses(origin, name, domain.active, ""),
    expiresAt: record.expiresAt ?? null,
    defaultCode: record.defaultCode ?? null,
    ...(admin ? { domain } : {}),
  };
}

export function publishedLink(record, rows, origin = "") {
  const { group, code } = splitLinkPath(record.code);
  const binding = group && bindingFor(rows, group, "active");
  return {
    group, code, path: record.code,
    ...addresses(origin, record.code, binding, code),
    url: record.url,
    title: record.title || "",
    status: isExpired(record) ? "expired" : "active",
    expiresAt: record.expiresAt || null,
    visits: Number(record.visits) || 0,
    lastVisitAt: record.lastVisitAt || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
