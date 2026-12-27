// These hosts serve the shared homepage, admin and API. Keep this allowlist explicit.
const primary = "vyu.cc";
const alias = "667989.xyz";
const platformHosts = new Set([primary, alias, "127.0.0.1", "localhost"]);

export function platformOrigin(origin) {
  return origin === "https://" + alias ? "https://" + primary : origin;
}

export function isPlatformHost(hostname) {
  return platformHosts.has(hostname.toLowerCase());
}

export function isPlatformRequest(request) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  return isPlatformHost(url.hostname) && (origin === null || origin === url.origin);
}

export function normalizeDomain(input, local = false) {
  if (typeof input !== "string") return null;
  const name = input.trim().toLowerCase().replace(/\.$/, "");
  const labels = name.split(".");
  if (name.length > 253 || labels.length < 2 || isPlatformHost(name)) return null;
  if (!labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  if (!/^[a-z][a-z0-9-]+$/.test(labels.at(-1)) || (!local && labels.at(-1) === "localhost")) return null;
  return name;
}

export function brandOrigin(hostname, origin) {
  if (!hostname) return null;
  if (hostname.endsWith(".localhost") && origin) {
    const platform = new URL(origin);
    if (platform.hostname === "127.0.0.1" && platform.protocol === "http:") return "http://" + hostname + ":" + platform.port;
  }
  return "https://" + hostname;
}
