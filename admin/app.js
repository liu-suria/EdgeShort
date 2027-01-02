import { clearAgent, openAgentDialog } from "./agent.js";
import { connectSession, request } from "./api.js";
import { clearDialogs, openLinkDialog } from "./dialogs.js";
import { getLanguage, localError, setLanguage, t } from "./i18n.js";
import { changeDefault, clearList, deleteLink, displayPage, loadLinks, renderList } from "./list.js";
import { downloadQr, enableQr, toggleQr } from "./qr.js";
import { isAdmin, state } from "./state.js";
import { $, copyText, setMessage, translate } from "./ui.js";

const LANGUAGE_KEY = "edgeshort:language", PENDING_KEY = "edgeshort:pending-login";
const loginView = $("#login-view"), setupView = $("#setup-view"), dashboard = $("#dashboard");
const loginForm = $("#login-form"), password = $("#password"), loginError = $("#login-error");

// --- Language ---
setLanguage(localStorage.getItem(LANGUAGE_KEY));
function applyLanguage() {
  const zh = getLanguage() === "zh";
  document.documentElement.lang = zh ? "zh-CN" : "en";
  document.title = zh ? "柿柿短链 — 管理后台" : "柿柿短链 — Admin";
  translate(document);
  $("#toggle-password").textContent = t(password.type === "password" ? "show" : "hide");
  $("#language-toggle").textContent = zh ? "EN" : "中文";
  $("#language-toggle").ariaLabel = zh ? "Switch to English" : "切换至中文";
  if (state.user) renderList();
}
$("#language-toggle").addEventListener("click", () => {
  setLanguage(getLanguage() === "zh" ? "en" : "zh");
  localStorage.setItem(LANGUAGE_KEY, getLanguage());
  applyLanguage();
});

// --- Sign-in, first setup and dashboard views ---
function showView(view) {
  for (const section of [loginView, setupView, dashboard]) section.hidden = section !== view;
  $("#sign-out").hidden = view !== dashboard;
  $("#current-user").textContent = state.user?.username ?? "";
}
function clearPrivateView() { clearDialogs(); clearAgent(); clearList(); }
function showLogin(error) {
  state.user = null; clearPrivateView();
  showView(loginView);
  if (error) setMessage(loginError, error);
  password.focus();
}
function showSetup(needsProof) {
  showLogin();
  showView(setupView);
  $("#setup-proof-field").hidden = !needsProof;
  $("#setup-proof").required = needsProof;
  $("#setup-name").focus();
}
let openPairOnLogin = new URLSearchParams(location.search).get("connect") === "device";
function showDashboard(user, page) {
  state.user = user;
  clearPrivateView();
  $("#users-button").hidden = $("#new-group").hidden = !isAdmin();
  sessionStorage.removeItem(PENDING_KEY);
  setMessage(loginError, null);
  showView(dashboard);
  if (page) displayPage(page); else loadLinks();
  if (openPairOnLogin) { openPairOnLogin = false; openAgentDialog(); }
}
async function refreshIdentity() {
  const previous = state.user;
  if (!previous) return;
  try {
    const data = await request("/api/auth/session");
    if (state.user !== previous) return;
    if (!data.authenticated) return showLogin();
    if (data.user && (previous.username !== data.user.username || previous.revision !== data.user.revision)) showDashboard(data.user);
  } catch { /* The next management request is independently authorized. */ }
}
connectSession({ denied: refreshIdentity, expired: showLogin });
window.addEventListener("focus", refreshIdentity);
setInterval(() => { if (!document.hidden && state.user?.role === "member") refreshIdentity(); }, 15000);

$("#setup-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget, button = $("button[type=submit]", form), errorBox = $("#setup-error");
  const username = $("#setup-name").value.trim();
  if ($("#setup-password").value !== $("#setup-confirm").value) return setMessage(errorBox, localError("mismatch"));
  button.disabled = true; setMessage(errorBox, null);
  try {
    await request("/api/auth/setup", { method: "POST", body: { username, password: $("#setup-password").value, setupCode: $("#setup-proof").value.trim() } });
    form.reset(); $("#username").value = username;
    const session = await request("/api/auth/session?dashboard=1");
    if (session.authenticated) showDashboard(session.user, session.page);
    else showLogin(localError("sessionMissing"));
  } catch (error) {
    if (error.status === 409 && !(await request("/api/auth/session")).needsSetup) showLogin(error);
    else setMessage(errorBox, error);
  } finally { button.disabled = false; }
});
loginForm.addEventListener("submit", async event => {
  event.preventDefault(); setMessage(loginError, null);
  const button = $("button[type=submit]", loginForm);
  button.disabled = true;
  try {
    await request("/api/auth/login", { method: "POST", body: { username: $("#username").value.trim(), password: password.value } });
    password.value = "";
    sessionStorage.setItem(PENDING_KEY, "1");
    const session = await request("/api/auth/session?dashboard=1");
    if (!session.authenticated) throw localError("sessionMissing");
    // Staying in the same document avoids a second authentication check during navigation.
    history.replaceState(null, "", "/admin/?view=links");
    showDashboard(session.user, session.page);
  } catch (error) { setMessage(loginError, error); }
  finally { button.disabled = false; }
});
$("#toggle-password").addEventListener("click", event => {
  password.type = password.type === "password" ? "text" : "password";
  event.currentTarget.textContent = t(password.type === "password" ? "show" : "hide");
});
$("#sign-out").addEventListener("click", async () => {
  try { await request("/api/auth/logout", { method: "POST" }); } finally { showLogin(); }
});

// --- Dashboard actions ---
for (const button of [$("#new-link"), $("[data-new-link]")]) button.addEventListener("click", () => openLinkDialog());
$("#api-settings").addEventListener("click", openAgentDialog);
$("#clear-default").addEventListener("click", () => {
  if (confirm(t("confirmClear", { group: state.groupFilter }))) changeDefault(state.groupFilter, null);
});
const panel = $("#group-panel");
enableQr(panel);
panel.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const { dataset } = button;
  if (dataset.default) changeDefault(...dataset.default.split("/"));
  if (dataset.copy) copyText(dataset.copy, "copied");
  if (dataset.edit) openLinkDialog(state.links.find(link => link.path === dataset.edit));
  if (dataset.delete) deleteLink(dataset.delete);
  if (dataset.qr) toggleQr(button);
  if ("downloadQr" in dataset) downloadQr(button);
});
document.addEventListener("keydown", event => {
  if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
  event.preventDefault();
  $("#search").focus();
});
if (!/Mac|iP/.test(navigator.platform)) $("#search-shortcut").textContent = "Ctrl K";

(async () => {
  const pendingLogin = sessionStorage.getItem(PENDING_KEY) === "1";
  try {
    const data = await request("/api/auth/session?dashboard=1");
    if (data.needsSetup) return showSetup(data.needsProof);
    if (data.authenticated) return showDashboard(data.user, data.page);
    showLogin(pendingLogin && localError("sessionMissing"));
  } catch { showLogin(pendingLogin && localError("sessionUnknown")); }
})();
applyLanguage();
