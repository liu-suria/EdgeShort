import { escapeHtml } from "./format.js";
import { t } from "./i18n.js";
import { $, showToast } from "./ui.js";

// The QR library is only needed once someone opens a code.
let library;
function loadLibrary() {
  return library ||= new Promise(resolve => {
    const script = document.createElement("script");
    script.src = "/admin/qrcode.min.js?v=1";
    script.onload = () => resolve(Boolean(window.QRCode));
    script.onerror = () => { library = null; resolve(false); };
    document.head.append(script);
  });
}

function mountPopover(control) {
  if ($(".qr-popover", control)) return;
  const { label } = $(".qr-trigger", control).dataset;
  const caption = escapeHtml(label ? label + " · " + t("qrCode") : t("qrCode"));
  control.insertAdjacentHTML("beforeend", `<div class="qr-popover" role="group" aria-label="${caption}"><div class="qr-canvas"></div>
    <span class="qr-caption">${caption}</span><button class="button button-quiet" type="button" data-download-qr>${t("saveQrCode")}</button></div>`);
}

// The trigger can sit anywhere along a long address, so keep the code on screen.
function placePopover(popover) {
  popover.style.translate = "none";
  const { left, width } = popover.getBoundingClientRect();
  const limit = document.documentElement.clientWidth - width - 12;
  popover.style.translate = Math.max(12, Math.min(left, limit)) - left + "px 0";
}

async function renderQr(control) {
  mountPopover(control);
  placePopover($(".qr-popover", control));
  const holder = $(".qr-canvas", control);
  const loaded = await loadLibrary();
  if (holder.dataset.ready) return true;
  try {
    if (!loaded) throw new Error("QR library unavailable");
    new window.QRCode(holder, { text: $(".qr-trigger", control).dataset.qr, width: 176, height: 176, colorDark: "#0b1020", colorLight: "#ffffff", correctLevel: window.QRCode.CorrectLevel.M });
    holder.dataset.ready = "true";
    return true;
  } catch { showToast(t("qrCodeFailed")); return false; }
}

export function toggleQr(button) {
  const control = button.closest(".qr-control");
  const opening = !control.hasAttribute("data-pinned");
  document.querySelectorAll(".qr-control[data-pinned]").forEach(item => item.removeAttribute("data-pinned"));
  control.toggleAttribute("data-dismissed", !opening);
  if (opening) {
    control.setAttribute("data-pinned", "");
    renderQr(control);
  }
}

export async function downloadQr(button) {
  const control = button.closest(".qr-control");
  if (!await renderQr(control)) return;
  const canvas = $(".qr-canvas canvas", control);
  if (!canvas) return showToast(t("qrCodeFailed"));
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = `short-link-${$(".qr-trigger", control).dataset.file}.png`;
  link.click();
}

export function enableQr(panel) {
  function prepare(event) {
    const control = event.target.closest(".qr-control");
    if (!control || event.pointerType === "touch" || control.contains(event.relatedTarget)) return;
    control.removeAttribute("data-dismissed");
    renderQr(control);
  }
  panel.addEventListener("pointerover", prepare);
  panel.addEventListener("focusin", prepare);
  panel.addEventListener("focusout", event => {
    const control = event.target.closest(".qr-control");
    if (control && !control.contains(event.relatedTarget)) control.removeAttribute("data-pinned");
  });
  window.addEventListener("resize", () => {
    for (const popover of panel.querySelectorAll(".qr-popover")) if (popover.offsetWidth) placePopover(popover);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    document.querySelectorAll(".qr-control:is(:hover, :focus-within, [data-pinned])").forEach(control => {
      if (control.contains(document.activeElement)) $(".qr-trigger", control).focus();
      control.removeAttribute("data-pinned");
      control.setAttribute("data-dismissed", "");
    });
  });
}
