export const MAX_EXPIRY_DAYS = 36_500;
export const MAX_URL_LENGTH = 2048;
export const MAX_TITLE_LENGTH = 120;
export const MAX_CODE_LENGTH = 16;
export const CODE_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;
export const GROUP_PATTERN = /^[a-z][a-z0-9-]{0,15}$/;
const RESERVED_CODES = /^(?:admin|api|favicon|faviconico|robots|sitemap|assets|edge-functions|cloud-functions|index|login|logout)$/i;

export const isCodeShape = input => typeof input === "string" && CODE_PATTERN.test(input) && !RESERVED_CODES.test(input);

export const isGroupName = value => isCodeShape(value) && GROUP_PATTERN.test(value);

// Legacy records keep this identity when first edited, moved or upgraded.
export const linkId = link => link.id || "legacy-root:" + link.code;

export const linkPath = (group, code) => group ? group + "/" + code : code;

export function splitLinkPath(path) {
  const [first, second] = path.split("/");
  return second === undefined ? { group: "", code: first } : { group: first, code: second };
}

export function isLinkPath(path) {
  if (typeof path !== "string") return false;
  const slash = path.indexOf("/");
  return slash < 0 ? isCodeShape(path) : isGroupName(path.slice(0, slash)) && isCodeShape(path.slice(slash + 1));
}

// Validate each router parameter separately, including percent-decoded slashes.
export function routeLinkPath({ group, code } = {}) {
  if (!isCodeShape(code) || (group !== undefined && !isGroupName(group))) return null;
  return linkPath(group, code);
}

export function normaliseCode(input) {
  const code = String(input || "").trim();
  return isCodeShape(code) ? code : null;
}

export function normaliseUrl(input) {
  if (typeof input !== "string" || input.length > MAX_URL_LENGTH) return null;
  try {
    const url = new URL(input.trim());
    if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export const normaliseTitle = input => String(input ?? "").trim().slice(0, MAX_TITLE_LENGTH);

// An empty value deliberately means "never expires". The admin and API can
// supply a whole number of days (for example, `3` means the link expires three
// days after this request); ISO date strings remain supported by the API.
// Invalid or past values are kept distinct so API handlers can return a useful
// validation error.
export function normaliseExpiry(input) {
  if (input == null || String(input).trim() === "") return null;
  if (typeof input === "number") {
    if (!Number.isSafeInteger(input) || input < 1 || input > MAX_EXPIRY_DAYS) return undefined;
    return new Date(Date.now() + input * 86_400_000).toISOString();
  }
  if (typeof input !== "string" || input.length > 80) return undefined;
  const time = Date.parse(input);
  if (!Number.isFinite(time) || time <= Date.now()) return undefined;
  return new Date(time).toISOString();
}

export function makeCode() {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const limit = 256 - 256 % alphabet.length;
  const bytes = new Uint8Array(10);
  let code = "";
  while (code.length < 7) {
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < limit) code += alphabet[byte % alphabet.length];
      if (code.length === 7) break;
    }
  }
  return code;
}

export const isExpired = record => Boolean(record?.expiresAt) && Date.parse(record.expiresAt) <= Date.now();
