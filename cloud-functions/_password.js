import { activeMember, readAccount } from "../edge-functions/_accounts.js";
import { timingSafeEqual, toBase64Url } from "../edge-functions/_lib.js";

const iterations = 600000;

export async function derive(password, salt) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations,
  }, material, 256);
  return toBase64Url(bits);
}

export async function passwordRecord(password) {
  const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, digest: await derive(password, salt) };
}

export async function authenticate(store, config, username, password) {
  if (typeof password !== "string" || !password) return null;
  const isAdmin = username === config.username;
  const row = isAdmin ? config : await readAccount(store, username);
  // Keep the derivation work for unknown and disabled members.
  const digest = await derive(password, isAdmin ? config.salt : row?.salt || "edgeshort-unavailable-account");
  if ((!isAdmin && !activeMember(row, username)) || !timingSafeEqual(digest, row.digest)) return null;
  return isAdmin ? { username: "admin", version: 1 } : { username, version: row.version || 1 };
}
