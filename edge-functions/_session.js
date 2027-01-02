import { encoder, timingSafeEqual, toBase64Url } from "./_lib.js";

// The __Host- prefix prevents a subdomain from setting a competing session cookie.
export const COOKIE_NAME = "__Host-edgeshort_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

const cookiePattern = new RegExp(`(?:^|;)\\s*${COOKIE_NAME}\\s*=([^;]*)`, "g");
function sessionToken(request) {
  // Preserve last-cookie-wins without parsing unrelated values.
  const header = request.headers.get("Cookie") || "";
  let match, token = "";
  while ((match = cookiePattern.exec(header))) token = match[1];
  return token.trim();
}

let signingKey, importGeneration = 0;
async function hmac(value, secret) {
  let key = signingKey?.secret === secret ? signingKey?.key : null;
  if (!key) {
    // Each cold request owns its import. A late completion cannot undo rotation.
    const generation = ++importGeneration;
    key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    if (generation === importGeneration) signingKey = { secret, key };
  }
  return toBase64Url(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}

export async function createSession(sessionSecret, username = "admin", version = 1) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(18)));
  const unsigned = [issuedAt, nonce, username, version].join(".");
  return unsigned + "." + await hmac(unsigned, sessionSecret);
}

export async function sessionIdentity(request, sessionSecret) {
  const token = sessionToken(request);
  const parts = token.split(".");
  // Existing signed three-part sessions were exclusively issued to the site admin.
  if (![3, 5].includes(parts.length) || !/^\d{10}$/.test(parts[0]) || !/^[A-Za-z0-9_-]{16,}$/.test(parts[1])) return null;
  const signature = parts.pop();
  if (!timingSafeEqual(signature, await hmac(parts.join("."), sessionSecret))) return null;
  const now = Math.floor(Date.now() / 1000);
  if (+parts[0] > now + 60 || now - Number(parts[0]) > SESSION_MAX_AGE) return null;
  return { username: parts[2] ?? "admin", version: Number(parts[3] ?? 1) };
}

export function sessionCookie(value) {
  const maxAge = value ? SESSION_MAX_AGE : 0;
  return `${COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}
