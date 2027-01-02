import { localError } from "./i18n.js";
import { state } from "./state.js";

// app.js owns the sign-in views, so it registers what a rejected session should do.
const session = { denied() {}, expired() {} };
export const connectSession = handlers => Object.assign(session, handlers);
export const sessionExpired = () => session.expired();

export async function request(path, { method = "GET", body } = {}) {
  const user = state.user;
  let response, text;
  try {
    response = await fetch(path, {
      method, credentials: "include", cache: "no-store",
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    text = response.status === 204 ? "" : await response.text();
  } catch { throw localError("networkError"); }
  // The reply belongs to an account that is no longer the one on screen.
  if (user && user !== state.user) throw localError("sessionUnknown");
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* Reported by status below. */ }
  if (response.ok) return data;
  const { status } = response;
  const error = data?.error ? new Error(data.error) : localError(status >= 500 ? "serverError" : "requestFailed", { status });
  error.status = status;
  error.details = data?.details;
  if (state.user && [401, 403].includes(status) && path !== "/api/auth/session") session.denied();
  throw error;
}
