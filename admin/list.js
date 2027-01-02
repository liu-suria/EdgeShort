import { comparePageOrder, DASHBOARD_PAGE_SIZE, matchesSearch, searchTerm } from "../link-query.js";
import { request, sessionExpired } from "./api.js";
import { escapeHtml, formatDate, formatNumber } from "./format.js";
import { t } from "./i18n.js";
import { currentGroup, isAdmin, state } from "./state.js";
import { $, origin, setMessage, showToast } from "./ui.js";

const el = {
  loading: $("#loading-state"), error: $("#list-error"), partial: $("#partial-page"), empty: $("#empty-state"),
  noMatch: $("#no-match"), tableWrap: $("#table-wrap"), table: $("#links-table"), pager: $("#list-pager"),
  panel: $("#group-panel"), tabs: $("#group-tabs"), search: $("#search"),
};
const linkPath = path => "/api/links/" + path.split("/").map(encodeURIComponent).join("/");

// Every load or local change takes the next number, so a slower reply is ignored.
let listRequest = 0;
let searchTimer = null, listError = null;
let pageHistory = [""], nextCursor = null, displayedQuery = null;
const pageKey = () => JSON.stringify([state.groupFilter, el.search.value.trim(), pageHistory.at(-1)]);
const completePage = () => displayedQuery === pageKey() && pageHistory.length === 1 && !nextCursor;
function resetPages() { pageHistory = [""]; nextCursor = null; }

function setLoading(loading) {
  if (loading) {
    // Hold the height of the rows being replaced so the page does not jump.
    if (!el.tableWrap.hidden) el.loading.style.minHeight = el.tableWrap.offsetHeight + "px";
    for (const view of [el.empty, el.noMatch, el.tableWrap, el.error, el.partial, el.pager]) view.hidden = true;
  }
  el.loading.hidden = !loading;
  el.panel.setAttribute("aria-busy", String(loading));
}

function addressRows(resource, path) {
  const addresses = [["brand", resource.brandUrl], ["platform", resource.platformUrl]].filter(([, url]) => url);
  return addresses.map(([kind, url]) => {
    const href = escapeHtml(url);
    // The kind only needs naming when a link answers at both addresses.
    const label = addresses.length > 1 ? t(kind === "brand" ? "brandAddress" : "platformAddress") : "";
    const suffix = label && " · " + label;
    const display = escapeHtml(url.replace(/^https?:\/\//, ""));
    const file = escapeHtml(kind + "-" + path.replaceAll("/", "-"));
    return `<div class="address-row" data-kind="${kind}"${label && ` data-label="${label}"`}><a class="short-url" target="_blank" rel="noopener noreferrer" href="${href}" title="${href}">${display}</a><button class="icon-action copy" type="button" data-copy="${href}" aria-label="${t("copy")}${suffix}" title="${t("copy")}"></button><div class="qr-control"><button class="icon-action qr-trigger" type="button" data-qr="${href}" data-file="${file}" data-label="${label}" aria-label="${t("qrCode")}${suffix}" title="${t("qrCode")}"></button></div></div>`;
  }).join("");
}

function linkRow(link, groupByName) {
  const group = groupByName.get(link.group);
  const path = escapeHtml(link.path), url = escapeHtml(link.url), title = escapeHtml(link.title || "");
  let defaultAction = "";
  if (group?.defaultCode === link.code) defaultAction = `<span class="default-mark">${t("defaultMember")}</span>`;
  else if (group && link.status === "active") defaultAction = `<button class="row-action" type="button" data-default="${path}">${t("setDefault")}</button>`;
  return [
    `<tr><td class="code-cell">${addressRows(link, link.path)}${title && `<span class="link-note" title="${title}">${title}</span>`}</td>`,
    `<td class="destination-cell"><a class="destination" title="${url}" target="_blank" rel="noopener noreferrer" href="${url}">${url}</a></td>`,
    `<td class="number" data-label="${t("visits")}">${formatNumber(link.visits)}</td>`,
    `<td class="date" data-label="${t("expiresAt")}">${link.expiresAt ? formatDate(link.expiresAt) : t("neverExpires")}</td>`,
    `<td class="date" data-label="${t("updated")}">${formatDate(link.updatedAt)}</td>`,
    `<td class="row-actions">${defaultAction}<button class="row-action" type="button" data-edit="${path}">${t("edit")}</button>`,
    `<button class="row-action delete" type="button" data-delete="${path}">${t("delete")}</button></td></tr>`,
  ].join("");
}

function renderLinks() {
  // The pending page draws itself; until then the skeleton stands in for every view.
  if (!el.loading.hidden) return;
  const { links } = state;
  const partial = pageHistory.length > 1 || Boolean(nextCursor);
  const searching = Boolean(el.search.value.trim() || partial);
  const blank = !listError && links.length === 0;
  el.error.hidden = !listError;
  setMessage($("p", el.error), listError);
  el.partial.hidden = !blank || !partial;
  el.noMatch.hidden = !blank || !searching || partial;
  el.empty.hidden = !blank || searching;
  el.tableWrap.hidden = Boolean(listError) || links.length === 0;
  el.pager.hidden = Boolean(listError) || !partial;
  if (listError) {
    for (const id of ["#total-links", "#total-visits", "#links-summary"]) $(id).textContent = "—";
    return;
  }
  $("#prev-page").disabled = pageHistory.length === 1;
  $("#next-page").disabled = !nextCursor;
  $("#page-index").textContent = t("pageNumber", { n: pageHistory.length });
  $("h3", el.partial).textContent = t(nextCursor ? "partialPage" : "lastPage");
  $("#total-links").textContent = formatNumber(links.length);
  $("#total-visits").textContent = formatNumber(links.reduce((sum, link) => sum + (Number(link.visits) || 0), 0));
  $("#links-summary").textContent = links.length === 1 ? t("oneLink") : t("linkCount", { count: formatNumber(links.length) });
  const groupByName = new Map(state.groups.map(group => [group.name, group]));
  el.table.innerHTML = links.map(link => linkRow(link, groupByName)).join("");
}

export const canCreate = () => isAdmin() || state.groups.length > 0;

function renderTabs() {
  const tabs = [["*", t("allGroups")], ...(isAdmin() ? [["", t("rootLinks")]] : []), ...state.groups.map(({ name }) => [name, name])];
  if (!tabs.some(([value]) => value === state.groupFilter)) state.groupFilter = "*";
  const current = [...el.tabs.children];
  const focused = el.tabs.contains(document.activeElement);
  // Reusing the buttons keeps keyboard focus and scroll position across loads.
  if (current.length !== tabs.length || tabs.some(([value], i) => current[i].dataset.group !== value)) {
    el.tabs.replaceChildren(...tabs.map(([value]) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.id = value === "*" ? "tab-all" : value ? "tab-group-" + value : "tab-root";
      tab.dataset.group = value;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "group-panel");
      return tab;
    }));
  }
  for (const [i, tab] of [...el.tabs.children].entries()) {
    const active = tab.dataset.group === state.groupFilter;
    if (tab.textContent !== tabs[i][1]) tab.textContent = tabs[i][1];
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) el.panel.setAttribute("aria-labelledby", tab.id);
  }
  if (focused) $("[aria-selected=true]", el.tabs).focus({ preventScroll: true });
}

export function renderGroupOptions(select) {
  const selected = select.value;
  select.replaceChildren(...(isAdmin() ? [new Option(t("rootLinks"), "")] : []), ...state.groups.map(({ name }) => new Option(name, name)));
  select.value = selected;
}

function renderGroups() {
  renderTabs();
  $("#new-link").disabled = !canCreate();
  $("[data-new-link]").hidden = !canCreate();
  $("p", el.empty).textContent = t(canCreate() ? "noLinksDescription" : "noGrants");
  const select = $("#link-dialog[open] #link-group");
  if (select) renderGroupOptions(select);
  const group = currentGroup();
  $("#group-entry").hidden = !group;
  $("#group-addresses").innerHTML = group ? addressRows(group, group.name) : "";
  $("#default-summary").textContent = "";
  if (!group) return;
  $("#group-domain").hidden = !isAdmin();
  $("#group-domain").textContent = t("primaryDomain") + (group.domain?.pending ? " · " + t("pendingDomain") : "");
  $("#clear-default").hidden = !group.defaultCode;
  $("#default-summary").textContent = group.defaultCode ? t("defaultMember") + " · /" + group.name + "/" + group.defaultCode : t("noDefault");
  $("#default-summary").title = t("defaultDelay");
}

export function renderList() { renderGroups(); renderLinks(); }

export function displayPage(data) {
  listError = null;
  nextCursor = data.nextCursor; displayedQuery = pageKey();
  state.links = data.links; state.groups = data.groups;
  setLoading(false);
  renderList();
}

export async function loadLinks() {
  clearTimeout(searchTimer);
  const seq = ++listRequest;
  const query = new URLSearchParams({ limit: String(DASHBOARD_PAGE_SIZE) });
  if (pageHistory.at(-1)) query.set("cursor", pageHistory.at(-1));
  if (state.groupFilter !== "*") query.set("group", state.groupFilter);
  if (el.search.value.trim()) query.set("q", el.search.value.trim());
  setLoading(true);
  const { user } = state;
  const current = () => state.user === user && seq === listRequest;
  try {
    const data = await request("/api/links?" + query);
    if (current()) displayPage(data);
  } catch (error) {
    if (!current()) return;
    if (error.status === 401) return sessionExpired();
    displayedQuery = null; listError = error;
    setLoading(false); renderLinks();
  }
}

export function clearList() {
  clearTimeout(searchTimer);
  listRequest++; resetPages();
  listError = null; displayedQuery = null;
  state.links = []; state.groups = []; state.groupFilter = "*";
  el.search.value = "";
  setLoading(false);
  renderList();
}

// The displayed page already contains the outcome, so only redraw it.
function showLocally(links) {
  listRequest++; setLoading(false);
  state.links = links;
  renderLinks();
}
function reload() { resetPages(); return loadLinks(); }

export function showSavedLink(saved, editing) {
  const visible = (state.groupFilter === "*" || state.groupFilter === saved.group) &&
    matchesSearch(searchTerm(el.search.value), saved.path, saved);
  const sameRow = editing && saved.path === editing.path && visible && displayedQuery === pageKey() &&
    state.links.some(item => item.path === saved.path);
  if (sameRow) return showLocally(state.links.map(item => item.path === saved.path ? saved : item));
  const links = state.links.filter(item => item.path !== editing?.path && item.path !== saved.path);
  if (!completePage() || links.length + Number(visible) > DASHBOARD_PAGE_SIZE) return reload();
  if (visible) links.push(saved);
  showLocally(links.sort((a, b) => comparePageOrder(a, b, !isAdmin())));
}

export async function deleteLink(code) {
  if (!state.links.some(item => item.path === code) || !confirm(t("deleteConfirm", { code }))) return;
  try {
    await request(linkPath(code), { method: "DELETE" });
    if (completePage()) showLocally(state.links.filter(item => item.path !== code));
    else await reload();
    showToast(t("deleted"));
  } catch (error) { showToast(error.message); }
}

export function saveLink(body, editing) {
  return request(editing ? linkPath(editing.path) : "/api/links", { method: editing ? "PATCH" : "POST", body });
}

export async function updateGroup(name, body) {
  const { group } = await request("/api/groups/" + name, { method: "PATCH", body });
  state.groups = state.groups.map(item => item.name === name ? group : item);
  renderList();
}
export async function changeDefault(name, defaultCode) {
  try { await updateGroup(name, { defaultCode }); }
  catch (error) { showToast(error.message); }
}

export function showCreatedGroup(group) {
  listError = null; listRequest++; resetPages();
  state.groups = [...state.groups.filter(item => item.name !== group.name), group].sort((a, b) => a.name.localeCompare(b.name));
  state.groupFilter = group.name; state.links = []; el.search.value = ""; displayedQuery = pageKey();
  setLoading(false); renderList();
  // A freshly created group is empty; upgrades already have a home member.
  if (group.defaultCode) loadLinks();
}

export const groupAddress = name => state.groups.find(item => item.name === name)?.shortUrl.replace(/\/$/, "") || origin();

function selectGroup(tab) {
  state.groupFilter = tab.dataset.group;
  resetPages(); renderGroups(); loadLinks();
  tab.focus({ preventScroll: true });
  tab.scrollIntoView({ block: "nearest", inline: "nearest" });
}
el.tabs.addEventListener("click", event => {
  const tab = event.target.closest("[role=tab]");
  if (tab) selectGroup(tab);
});
el.tabs.addEventListener("keydown", event => {
  const tabs = [...el.tabs.children];
  const index = tabs.indexOf(event.target);
  if (index < 0) return;
  const destinations = {
    ArrowRight: (index + 1) % tabs.length,
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    Home: 0, End: tabs.length - 1,
  };
  if (!Object.hasOwn(destinations, event.key)) return;
  event.preventDefault();
  selectGroup(tabs[destinations[event.key]]);
});

function scheduleSearch(event) {
  clearTimeout(searchTimer);
  listRequest++;
  if (event.isComposing || !state.user) return;
  resetPages();
  searchTimer = setTimeout(loadLinks, 160);
}
el.search.addEventListener("input", scheduleSearch);
el.search.addEventListener("compositionend", scheduleSearch);
$("#retry-links").addEventListener("click", loadLinks);
$("#next-page").addEventListener("click", () => {
  if (nextCursor) { pageHistory.push(nextCursor); nextCursor = null; loadLinks(); }
});
$("#prev-page").addEventListener("click", () => {
  if (pageHistory.length > 1) { pageHistory.pop(); nextCursor = null; loadLinks(); }
});
