import { isPlatformHost } from "./edge-functions/_domain-names.js";
import { isCodeShape, isGroupName } from "./edge-functions/_link-model.js";

// Makers copies repository files with the static output. Match filenames only:
// "docs" and "test" are still valid short codes and group names.
function isProjectFile(path) {
  if (path.includes("%")) {
    try { path = decodeURIComponent(path); }
    catch { return false; }
  }
  return /^\/+(?:README\.md|middleware\.js|edgeone\.json|package(?:-lock)?\.json|(?:docs|test)\/.+\.[^/]+)$/i.test(path);
}

const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

// Intercept branded hosts before static files and management routes.
export function middleware({ request, next, rewrite }) {
  const url = new URL(request.url);
  if (isPlatformHost(url.hostname)) {
    if (request.method === "GET" || request.method === "HEAD") {
      const member = /^\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
      if (member && isGroupName(member[1]) && isCodeShape(member[2])) {
        return rewrite("/internal/links/redirect?group=" + member[1] + "&code=" + member[2]);
      }
    }
    return isProjectFile(url.pathname) ? notFound() : next();
  }
  const code = url.pathname.replace(/^\//, "").replace(/\/$/, "");
  if ((url.pathname !== "/" && !isCodeShape(code)) || !["GET", "HEAD"].includes(request.method)) {
    return notFound();
  }
  return rewrite("/internal/domains/resolve?member=" + encodeURIComponent(code));
}
