import { request } from "./api.js";
import { escapeHtml, formatDateTime } from "./format.js";
import { getLanguage, t } from "./i18n.js";
import { currentGroup, isAdmin, state } from "./state.js";
import { $, copyText, lazyDialog, origin, showDialog, showToast } from "./ui.js";

let apiKeys = [];
// Replies for an earlier opening of the dialog must not fill the current one.
let view = 0;
let inspectedPair = null, keyPoll;
const isActive = opened => opened === view && Boolean($("#api-dialog")?.open);

const apiDialog = lazyDialog("api-dialog", dialog => {
  $("#api-example-kind").addEventListener("change", renderExample);
  for (const [button, source, message] of [
    ["#copy-example", "#api-example", "exampleCopied"], ["#copy-mcp", "#mcp-endpoint", "textCopied"], ["#copy-prompt", "#agent-test-prompt", "textCopied"],
  ]) $(button).addEventListener("click", () => copyText($(source).textContent, message));
  $("#copy-api-key").addEventListener("click", () => copyText($("#api-key-value").value, "apiKeyCopied"));
  $("#api-key-form").addEventListener("submit", createKey);
  $("#api-key-list").addEventListener("click", event => {
    const button = event.target.closest("[data-revoke-api-key]");
    if (button) revokeKey(button.dataset.revokeApiKey);
  });
  $("#pair-code").addEventListener("input", resetPair);
  $("#pair-form").addEventListener("submit", event => { event.preventDefault(); pair("inspect"); });
  $("#approve-pair").addEventListener("click", () => { if (inspectedPair) pair("approve"); });
  $("#deny-pair").addEventListener("click", () => { if (inspectedPair) pair("deny"); });
  // Signing out removes the dialog before this event arrives.
  dialog.addEventListener("close", () => { if (dialog.isConnected && !dialog.open) clearSecrets(); });
});

function clearSecrets() {
  clearTimeout(keyPoll);
  resetPair();
  $("#pair-code").value = $("#api-key-value").value = "";
  $("#api-key-result").hidden = true;
}
const pairButtons = () => $("#api-dialog").querySelectorAll("#pair-form button, #pair-review button");

export async function openAgentDialog() {
  const dialog = apiDialog();
  const opened = ++view;
  for (const details of dialog.querySelectorAll("details")) details.open = false;
  clearSecrets();
  apiKeys = [];
  $("#api-key-list").replaceChildren();
  $("#api-keys-summary").textContent = t("loading");
  $("#generate-api-key").disabled = true;
  pairButtons().forEach(button => { button.disabled = false; });
  $("#connector-command").textContent = `node ./edgeshort.mjs pair --origin ${origin()}\ncodex mcp add edgeshort -- node "$PWD/edgeshort.mjs" serve --origin ${origin()}`;
  $("#api-key-form").reset();
  $("#api-base-url").textContent = origin() + "/api/v1";
  $("#mcp-endpoint").textContent = origin() + "/api/mcp";
  renderExample();
  showDialog(dialog);
  try {
    const { keys } = await request("/api/api-keys");
    if (!isActive(opened)) return;
    apiKeys = [...apiKeys, ...keys.filter(key => !apiKeys.some(item => item.id === key.id))];
    renderKeys();
  } catch (error) { if (isActive(opened)) $("#api-keys-summary").textContent = error.message; }
  finally { if (isActive(opened)) $("#generate-api-key").disabled = false; }
}
export function clearAgent() { clearTimeout(keyPoll); view++; apiKeys = []; inspectedPair = null; }

// --- Keys ---
function renderKeys() {
  $("#api-keys-summary").textContent = t("apiKeyCount", { count: apiKeys.length });
  $("#api-key-list").innerHTML = apiKeys.map(key => {
    const status = key.revokedAt ? `<span class="api-key-status revoked">${t("apiKeyRevoked")}</span>`
      : `<button class="row-action delete" type="button" data-revoke-api-key="${escapeHtml(key.id)}">${t(key.source === "device" ? "disconnect" : "revoke")}</button>`;
    const usage = key.lastUsedAt ? t("apiKeyLastUsed", { date: formatDateTime(key.lastUsedAt) }) : t("apiKeyNeverUsed");
    return `<div class="api-key-row"><div><strong>${key.source === "device" ? t("device") + " · " : ""}${escapeHtml(key.name)}</strong><code>${escapeHtml(key.prefix)}••••••••••••</code><span>${usage}</span></div>${status}</div>`;
  }).join("") || `<p class="api-key-empty">${t("apiKeyNone")}</p>`;
}
function mergeKey(key) {
  apiKeys = [key, ...apiKeys.filter(item => item.id !== key.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  renderKeys();
}
async function createKey(event) {
  event.preventDefault();
  const button = $("#generate-api-key"), name = $("#api-key-name"), opened = view;
  button.disabled = true;
  try {
    const data = await request("/api/api-keys", { method: "POST", body: { name: name.value } });
    if (!isActive(opened)) return;
    const { value, ...key } = data.key;
    $("#api-key-value").value = value; $("#api-key-result").hidden = false; name.value = "";
    mergeKey(key);
  } catch (error) { if (isActive(opened)) showToast(error.message); }
  finally { if (isActive(opened)) button.disabled = false; }
}
async function revokeKey(id) {
  const key = apiKeys.find(item => item.id === id), opened = view;
  if (!key || !confirm(t("revokeApiKeyConfirm", { name: key.name }))) return;
  try {
    await request("/api/api-keys/" + encodeURIComponent(id), { method: "DELETE" });
    if (!isActive(opened)) return;
    mergeKey({ ...key, revokedAt: new Date().toISOString() });
    showToast(t("apiKeyRevokedToast"));
  } catch (error) { if (isActive(opened)) showToast(error.message); }
}

// --- Device pairing ---
const PAIR_ERRORS = { invalid_or_expired_code: "pairInvalid", already_decided: "decided", slow_down: "limited", lookup_again: "pairInvalid" };
function resetPair() {
  inspectedPair = null;
  $("#pair-review").hidden = true;
  $("#pair-result").textContent = "";
}
async function pair(action) {
  const opened = view, prior = inspectedPair;
  const input = $("#pair-code"), result = $("#pair-result"), buttons = pairButtons();
  const code = input.value.trim();
  const current = () => isActive(opened) && input.value.trim() === code;
  buttons.forEach(button => { button.disabled = true; });
  try {
    const data = await request("/api/device/authorize", { method: "POST", body: { action, user_code: code, pairId: prior?.pairId } });
    if (!current()) return;
    if (action === "inspect") {
      inspectedPair = data;
      const scope = data.role === "admin" ? t("adminScope") : t("memberScope") + " · " + (data.groups.join(", ") || t("noScope"));
      $("#pair-device").textContent = data.clientName;
      $("#pair-rights").textContent = data.username + " · " + scope;
      $("#pair-until").textContent = t("until") + " " + formatDateTime(data.expiresAt);
      result.textContent = ""; $("#pair-review").hidden = false;
    } else {
      resetPair(); input.value = "";
      result.textContent = t(action === "approve" ? "pairAllowed" : "pairDenied");
      if (action === "approve") pollDevice(prior.pairId, opened);
    }
  } catch (error) {
    if (!current()) return;
    resetPair();
    result.textContent = PAIR_ERRORS[error.message] ? t(PAIR_ERRORS[error.message]) : error.message;
  } finally { if (isActive(opened)) buttons.forEach(button => { button.disabled = false; }); }
}
function pollDevice(id, opened) {
  clearTimeout(keyPoll);
  let attempts = 0;
  async function poll() {
    const timer = keyPoll;
    if (!isActive(opened)) return;
    try {
      const { keys } = await request("/api/api-keys?id=" + encodeURIComponent(id));
      if (!isActive(opened) || timer !== keyPoll) return;
      const key = keys.find(item => item.id === id);
      if (key) { if (!apiKeys.some(item => item.id === id)) mergeKey(key); }
      else if (++attempts < 8) keyPoll = setTimeout(poll, 2500);
    } catch (error) { if (isActive(opened) && timer === keyPoll) showToast(error.message); }
  }
  keyPoll = setTimeout(poll, 2500);
}

// --- Examples ---
function renderExample() {
  const base = origin() + "/api/v1", endpoint = origin() + "/api/mcp";
  const group = (currentGroup() ?? state.groups[0])?.name;
  const picker = $("#api-example-kind");
  const create = $('[value="create"]', picker);
  create.disabled = !group && !isAdmin();
  if (create.disabled && picker.value === "create") picker.value = "list";
  const auth = '-H "Authorization: Bearer $EDGESHORT_KEY"';
  const json = "-H 'Content-Type: application/json'";
  const command = (url, flags) => ['curl --fail-with-body -sS "' + url + '"', ...flags].join(" \\\n  ");
  const rpc = (method, params, id) => "rpc '" + JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "'";
  const examples = {
    list: () => command(base + "/groups", [auth]),
    create: () => command(base + "/links", [auth, json, "-d '" + JSON.stringify({ group: group || "", url: "https://example.com/campaign", title: "Agent demo", expiresAt: 7 }) + "'"]),
    mcp: () => [
      "rpc() {", "  " + command(endpoint, [auth, json, "-H 'Accept: application/json, text/event-stream'", '-H "MCP-Protocol-Version: 2025-11-25"', '-d "$1"']), "}",
      rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "short-link-agent", version: "1" } }, 1),
      rpc("notifications/initialized", {}), rpc("tools/list", {}, 2), rpc("tools/call", { name: "list_groups", arguments: {} }, 3),
    ].join("\n"),
    agent: () => (getLanguage() === "zh" ? [
      "通过 Streamable HTTP 连接 " + endpoint + "，Bearer 凭据从密钥管理器读取。",
      "发现工具后先调用 list_groups，选择已授权的组。创建链接使用 create_link，分享返回的 structuredContent.link.shortUrl。",
      "需要 REST 时导入 " + origin() + "/admin/openapi.json",
    ] : [
      "Connect to " + endpoint + " using Streamable HTTP and a Bearer credential from the secret store.",
      "Discover tools, call list_groups, then use create_link in an authorized group. Share structuredContent.link.shortUrl.",
      "For REST tools, import " + origin() + "/admin/openapi.json",
    ]).join("\n"),
  };
  $("#api-example").textContent = examples[picker.value]();
}
