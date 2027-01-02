import { request } from "./api.js";
import { formatDateTime, remainingDays } from "./format.js";
import { t } from "./i18n.js";
import { groupAddress, loadLinks, renderGroupOptions, saveLink, showCreatedGroup, showSavedLink, updateGroup } from "./list.js";
import { currentGroup, isAdmin, state } from "./state.js";
import { $, copyText, discardDialogs, guardDialog, lazyDialog, newDialogView, origin, showDialog, showToast } from "./ui.js";

// --- Create or edit a link ---
let editing = null, linkExpiryDirty = false;
const linkDialog = lazyDialog("link-dialog", dialog => {
  const days = $("#link-expires-at"), save = $("#save-link"), error = $("#link-error");
  $("#link-group").addEventListener("change", showPrefix);
  $("#clear-expiry").addEventListener("click", () => { linkExpiryDirty = true; days.value = ""; });
  days.addEventListener("input", () => { linkExpiryDirty = true; });
  $("#link-form").addEventListener("submit", async event => {
    event.preventDefault(); error.textContent = ""; save.disabled = true;
    const link = editing;
    const body = { url: $("#link-url").value, title: $("#link-title").value, group: $("#link-group").value, code: $("#link-code").value.trim() };
    if (!link || linkExpiryDirty) body.expiresAt = days.value.trim() ? Number(days.value) : "";
    const active = guardDialog(dialog, () => editing === link);
    try {
      if (link) {
        for (const field of ["code", "group", "url", "title"]) if (body[field] === link[field]) delete body[field];
        if (!Object.keys(body).length) return dialog.close();
        body.expectedUpdatedAt = link.updatedAt ?? null;
      }
      const { link: saved } = await saveLink(body, link);
      const foreground = active();
      if (foreground) dialog.close();
      showSavedLink(saved, link);
      if (!foreground) return;
      showToast(t(link ? "updatedToast" : "created"));
      if (!link) copyText(saved.shortUrl, "copied");
    } catch (failure) { if (active()) error.textContent = failure.message; }
    finally { if (active()) save.disabled = false; }
  });
});
function showPrefix() { $("#code-prefix").textContent = groupAddress($("#link-group").value); }
function showLinkMode() {
  $("#dialog-title").textContent = t(editing ? "editShortLink" : "createShortLink");
  $("#save-link").textContent = t(editing ? "saveChanges" : "newLink");
  $("#code-help").textContent = t(editing ? "editCodeHelp" : "codeHelp");
}
export function openLinkDialog(link = null) {
  const dialog = linkDialog();
  editing = link; linkExpiryDirty = false;
  $("#link-form").reset(); $("#link-error").textContent = "";
  showLinkMode();
  const group = $("#link-group"), code = $("#link-code");
  renderGroupOptions(group);
  group.value = link?.group ?? (state.groupFilter !== "*" ? state.groupFilter : isAdmin() ? "" : state.groups[0]?.name);
  showPrefix();
  code.required = Boolean(link); $("#code-optional").hidden = Boolean(link);
  if (link) {
    code.value = link.code; $("#link-url").value = link.url;
    $("#link-title").value = link.title || ""; $("#link-expires-at").value = remainingDays(link.expiresAt);
  }
  $("#save-link").disabled = false;
  showDialog(dialog);
  $("#link-url").focus();
}

// --- Create a group ---
const groupDialog = lazyDialog("group-dialog", dialog => {
  const name = $("#group-name"), error = $("#group-error"), submit = $("button[type=submit]", dialog);
  name.addEventListener("input", () => { submit.disabled = false; showGroupPreview(); });
  $("#group-form").addEventListener("submit", async event => {
    event.preventDefault();
    const value = name.value;
    const active = guardDialog(dialog, () => name.value === value);
    const create = body => request("/api/groups", { method: "POST", body });
    submit.disabled = true;
    try {
      let data;
      try { data = await create({ name: value }); }
      catch (failure) {
        if (!active()) return;
        if (failure.status !== 409 || failure.details?.reason !== "root_exists") throw failure;
        if (!confirm(t("confirmUpgrade", { name: value }) + "\n" + failure.details.url)) return;
        data = await create({ name: value, upgradeRoot: true, expectedRoot: failure.details });
      }
      // A background upgrade can replace a visible root with a home member.
      // Refresh the current query without navigating away from the new dialog.
      if (!active()) return loadLinks();
      dialog.close();
      showCreatedGroup(data.group);
    } catch (failure) { if (active()) error.textContent = failure.message; }
    finally { if (active()) submit.disabled = false; }
  });
});
function showGroupPreview() { $("#group-preview").textContent = origin() + "/" + ($("#group-name").value || "gome"); }
$("#new-group").addEventListener("click", () => {
  const dialog = groupDialog();
  $("#group-form").reset(); $("#group-error").textContent = "";
  $("button[type=submit]", dialog).disabled = false;
  showGroupPreview();
  showDialog(dialog);
  $("#group-name").focus();
});

// --- Group entry expiry ---
let groupExpiryDirty = false;
const expiryDialog = lazyDialog("expiry-dialog", dialog => {
  const days = $("#group-days");
  days.addEventListener("input", () => { groupExpiryDirty = true; });
  $("#group-expiry-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!groupExpiryDirty) return dialog.close();
    const name = state.groupFilter;
    const active = guardDialog(dialog, () => state.groupFilter === name);
    try {
      await updateGroup(name, { expiresAt: days.value ? Number(days.value) : null });
      if (active()) { dialog.close(); showToast(t("updatedToast")); }
    } catch (error) { if (active()) $("#group-expiry-error").textContent = error.message; }
  });
});
$("#group-expiry").addEventListener("click", () => {
  const dialog = expiryDialog(), group = currentGroup();
  $("#current-group-expiry").textContent = "/" + group.name + " · " + (group.expiresAt ? formatDateTime(group.expiresAt) : t("neverExpires"));
  groupExpiryDirty = false;
  $("#group-days").value = remainingDays(group.expiresAt);
  $("#group-expiry-error").textContent = "";
  showDialog(dialog);
});

// --- Group domain ---
const DOMAIN_ACTIONS = { configure: "applyDomain", approve: "approveDomain", reject: "rejectDomain", unbind: "unbindDomain" };
const domainDialog = lazyDialog("domain-dialog", dialog => {
  const input = $("#domain-name"), error = $("#domain-error");
  async function run(action) {
    const group = currentGroup();
    const active = guardDialog(dialog, () => state.groupFilter === group.name);
    const bound = group.domain?.active;
    const target = action === "configure" ? { hostname: input.value.trim(), id: bound?.id ?? null }
      : action === "unbind" ? bound : group.domain?.pending;
    if (!target || !confirm(t("confirmDomain", { host: target.hostname, action: t(DOMAIN_ACTIONS[action]) }))) return;
    const body = { action, id: target.id, ...(action === "configure" && { hostname: target.hostname }) };
    try {
      await request("/api/groups/" + group.name + "/domain", { method: "POST", body });
      if (active()) { error.textContent = ""; input.value = ""; }
      await loadLinks();
      if (active()) renderDomain(dialog);
    } catch (failure) { if (active()) error.textContent = failure.message; }
  }
  $("#domain-form").addEventListener("submit", event => { event.preventDefault(); run("configure"); });
  for (const action of ["approve", "reject", "unbind"]) $("#" + action + "-domain").addEventListener("click", () => run(action));
});
function renderDomain(dialog) {
  const group = currentGroup();
  if (!group || !isAdmin()) return dialog.close();
  const { active, pending } = group.domain ?? {};
  $("#domain-name").value = active?.hostname || "";
  $("#domain-current").textContent = group.name + " · " + t("activeDomain") + " · " + group.shortUrl;
  $("#domain-pending").textContent = pending ? t("pendingDomain") + " · " + pending.hostname + " · " + pending.requestedBy : "";
  $("#domain-help").textContent = t(location.hostname === "127.0.0.1" ? "localDomain" : "reviewDomain");
  $("#domain-field").hidden = $("#domain-name").disabled = $("#apply-domain").hidden = Boolean(pending);
  $("#approve-domain").hidden = $("#reject-domain").hidden = !pending;
  $("#unbind-domain").hidden = !active;
}
$("#group-domain").addEventListener("click", () => {
  if (!isAdmin() || !currentGroup()) return;
  const dialog = domainDialog();
  $("#domain-form").reset(); $("#domain-error").textContent = "";
  renderDomain(dialog);
  showDialog(dialog);
});

// --- Accounts ---
let accounts = [];
// A background save can refresh the account list without changing the displayed fields.
let accountFormRevision = null;
const selectedAccount = () => accounts.find(user => user.username === $("#managed-user").value);
const usersDialog = lazyDialog("users-dialog", dialog => {
  const picker = $("#managed-user"), error = $("#account-error"), save = $("#save-user");
  picker.addEventListener("change", renderAccountForm);
  $("#users-form").addEventListener("submit", async event => {
    event.preventDefault();
    const account = selectedAccount();
    const boxes = [...$("#account-groups").querySelectorAll("input")];
    const body = account ? { enabled: $("#account-enabled").checked, revision: accountFormRevision }
      : { username: $("#account-name").value.trim(), password: $("#account-password").value };
    if (!account || boxes.some(box => box.checked !== box.defaultChecked)) {
      body.groups = boxes.filter(box => box.checked).map(box => box.value);
    }
    const active = guardDialog(dialog, () => picker.value === (account?.username ?? ""));
    save.disabled = true;
    try {
      const { user } = await request(account ? "/api/users/" + account.username : "/api/users", { method: account ? "PATCH" : "POST", body });
      if (accounts.some(item => item.username === user.username && item.revision > user.revision)) return;
      accounts = [...accounts.filter(item => item.username !== user.username), user]
        .sort((a, b) => a.username.localeCompare(b.username));
      if (active()) {
        renderAccountOptions(user.username); renderAccountForm(); showToast(t("updatedToast"));
      } else if (dialog.open) renderAccountOptions(picker.value);
    } catch (failure) { if (active()) error.textContent = failure.message; }
    finally { if (active()) save.disabled = false; }
  });
});
function renderAccountForm() {
  newDialogView();
  $("#save-user").disabled = false;
  const account = selectedAccount();
  const name = $("#account-name"), password = $("#account-password");
  accountFormRevision = account?.revision ?? null;
  $("#account-create-fields").hidden = Boolean(account);
  name.required = password.required = !account;
  name.disabled = password.disabled = Boolean(account);
  name.value = password.value = "";
  $("#account-status").hidden = !account;
  $("#account-enabled").checked = account?.enabled ?? true;
  $("#account-error").textContent = "";
  // A failed or stale link page may omit groups already assigned to this account.
  const names = new Set([...state.groups.map(group => group.name), ...(account?.groups ?? [])]);
  $("#account-groups").replaceChildren(...Array.from(names, group => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox"; box.value = group; box.defaultChecked = account?.groups.includes(group) ?? false;
    label.append(box, group); return label;
  }));
}
function renderAccountOptions(selected) {
  const picker = $("#managed-user");
  picker.replaceChildren(new Option(t("createUser"), ""), ...accounts.map(user =>
    new Option(user.username + (user.enabled ? "" : " · " + t("disabled")), user.username)));
  picker.value = selected;
}
$("#users-button").addEventListener("click", async () => {
  const current = newDialogView();
  try {
    const data = await request("/api/users");
    if (!current()) return;
    accounts = data.users;
    const dialog = usersDialog();
    renderAccountOptions(""); renderAccountForm();
    showDialog(dialog);
  } catch (error) { if (current()) showToast(error.message); }
});

export function clearDialogs() {
  discardDialogs();
  editing = null; accounts = []; accountFormRevision = null;
}
