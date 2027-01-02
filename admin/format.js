import { locale } from "./i18n.js";

const STYLES = {
  date: { year: "numeric", month: "short", day: "numeric" },
  dateTime: { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" },
};
// Intl constructors are expensive next to format(), which runs several times per row.
const formatters = new Map();
function formatter(style) {
  const key = locale() + style;
  if (!formatters.has(key)) {
    formatters.set(key, style === "number" ? new Intl.NumberFormat(locale())
      : new Intl.DateTimeFormat(locale(), STYLES[style]));
  }
  return formatters.get(key);
}

// new Date(null) is the epoch, so absent values must not reach the formatter.
function formatTime(value, style) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? formatter(style).format(time) : "—";
}
export const formatDate = value => formatTime(value, "date");
export const formatDateTime = value => formatTime(value, "dateTime");
export const formatNumber = value => formatter("number").format(Number(value) || 0);

export function remainingDays(value) {
  const expiresAt = value ? Date.parse(value) : NaN;
  return Number.isFinite(expiresAt) ? String(Math.max(1, Math.ceil((expiresAt - Date.now()) / 86_400_000))) : "";
}

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" };
export const escapeHtml = value => String(value).replace(/[&<>'"]/g, character => ENTITIES[character]);
