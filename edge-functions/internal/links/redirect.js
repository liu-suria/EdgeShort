import { redirectPath } from "../../[code].js";
import { routeLinkPath } from "../../_link-model.js";
import { isPlatformHost } from "../../_domain-names.js";
import { shortLinkErrorPage } from "../../_error-page.js";

export function onRequestGet(context) {
  const url = new URL(context.request.url);
  const group = url.searchParams.get("group"), code = url.searchParams.get("code");
  const path = routeLinkPath({ group, code });
  if (!isPlatformHost(url.hostname) || !path) return shortLinkErrorPage("invalid");
  return redirectPath(context, path, undefined, url.origin);
}
export const onRequestHead = onRequestGet;
