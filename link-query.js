// Shared by the static dashboard and Edge. Keep this module public and dependency-free.
export const DASHBOARD_PAGE_SIZE = 20;
export const MEMBER_SEPARATOR = "~";

// Blob lists by the entire filename. The suffix affects the order of e.g. a and a-b.
export const pathFile = path => path.replace("/", MEMBER_SEPARATOR) + ".json";

export function comparePageOrder(left, right, scoped) {
  if (scoped && left.group !== right.group) return left.group < right.group ? -1 : 1;
  const a = pathFile(left.path), b = pathFile(right.path);
  return a < b ? -1 : a > b ? 1 : 0;
}

export const searchTerm = value => (value || "").trim().toLowerCase();

export function matchesSearch(needle, path, { url, title }) {
  return !needle || [path, url, title].join(" ").toLowerCase().includes(needle);
}
