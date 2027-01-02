import { t } from "./i18n.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const origin = () => window.location.origin;

const TRANSLATED = { i18n: "textContent", i18nPlaceholder: "placeholder", i18nLabel: "ariaLabel", i18nTitle: "title" };
export function translate(root) {
  for (const node of root.querySelectorAll("[data-i18n], [data-i18n-placeholder], [data-i18n-label], [data-i18n-title]")) {
    for (const [name, property] of Object.entries(TRANSLATED)) {
      if (node.dataset[name]) node[property] = t(node.dataset[name]);
    }
  }
}

let toastTimer;
export function showToast(message) {
  const toast = $("#toast");
  // Reopening the popover lifts it above a dialog opened since the last message.
  if (toast.matches(":popover-open")) toast.hidePopover();
  toast.showPopover();
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.hidePopover(), 2600);
}
export async function copyText(text, message) {
  try { await navigator.clipboard.writeText(text); showToast(t(message)); }
  catch { showToast(t("copyFailed")); }
}

// Dialogs stay in inert templates until first use.
export function lazyDialog(id, wire) {
  return () => {
    const mounted = $("#" + id);
    if (mounted) return mounted;
    document.body.append($("#" + id + "-template").content.cloneNode(true));
    const dialog = $("#" + id);
    translate(dialog);
    dialog.querySelectorAll("[data-close]").forEach(button => button.addEventListener("click", () => dialog.close()));
    wire(dialog);
    return dialog;
  };
}
// Discarding the nodes also discards whatever the previous account typed or was shown.
export function discardDialogs() {
  dialogGeneration++;
  document.querySelectorAll("dialog").forEach(dialog => { dialog.close(); dialog.remove(); });
}

// A reopened dialog can show the same resource while an older save is pending.
let dialogGeneration = 0;
export function newDialogView() {
  const generation = ++dialogGeneration;
  return () => dialogGeneration === generation;
}
export function showDialog(dialog) {
  dialogGeneration++;
  dialog.showModal();
}
export function guardDialog(dialog, sameResource) {
  const generation = dialogGeneration;
  return () => dialog.open && dialogGeneration === generation && sameResource();
}
