import { t } from "./i18n.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const origin = () => window.location.origin;

const TRANSLATED = { i18nPlaceholder: "placeholder", i18nLabel: "ariaLabel", i18nTitle: "title" };
export function translate(root) {
  for (const node of root.querySelectorAll("[data-i18n], [data-i18n-placeholder], [data-i18n-label], [data-i18n-title]")) {
    if (node.dataset.i18n) node.textContent = t(node.dataset.i18n, JSON.parse(node.dataset.i18nValues ?? "{}"));
    for (const [name, property] of Object.entries(TRANSLATED)) {
      if (node.dataset[name]) node[property] = t(node.dataset[name]);
    }
  }
}

// Shows an error, or clears the node. Server text stays as sent; our own text stays translatable.
export function setMessage(node, error) {
  node.textContent = error?.i18n ? t(error.i18n.key, error.i18n.values) : error?.message ?? "";
  if (error?.i18n) {
    node.dataset.i18n = error.i18n.key;
    node.dataset.i18nValues = JSON.stringify(error.i18n.values ?? {});
  } else {
    delete node.dataset.i18n;
    delete node.dataset.i18nValues;
  }
}

const toast = $("#toast");
// The popover top layer lifts the toast above an open dialog, where supported.
const canPopover = typeof toast.showPopover === "function" && typeof toast.hidePopover === "function";
let toastTimer, announcer;
function hideToast() {
  clearTimeout(toastTimer);
  toast.classList.remove("show");
  if (canPopover && toast.matches(":popover-open")) toast.hidePopover();
  if (announcer) {
    announcer.textContent = "";
    announcer.className = "sr-only";
    announcer = null;
  }
}
export function showToast(message) {
  hideToast();
  toast.classList.add("show");
  if (canPopover) toast.showPopover();
  toast.textContent = message;
  // A modal dialog makes everything outside it inert, so it announces for itself.
  announcer = $("dialog[open] > [data-announcer]");
  if (announcer) {
    announcer.className = canPopover ? "sr-only" : "toast show";
    announcer.textContent = message;
  }
  toastTimer = setTimeout(hideToast, 2600);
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
    dialog.insertAdjacentHTML("afterbegin", '<div class="sr-only" role="status" aria-live="polite" data-announcer></div>');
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
