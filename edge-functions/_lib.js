export const encoder = /* @__PURE__ */ new TextEncoder();
const decoder = /* @__PURE__ */ new TextDecoder();

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

// SDK exceptions can contain object paths, request details and credentials.
export function logFailure(operation, error) {
  const status = error?.status;
  if (Number.isInteger(status) && status >= 400 && status < 600) console.error(operation, { status });
  else console.error(operation);
}

// Expected failures (HttpError) keep their own status and message. Anything else
// is logged and answered with a generic message so internals are never leaked.
export function errorResponse(error, respond, fallback) {
  if (error instanceof HttpError) return respond({ error: error.message, details: error.details }, error.status);
  logFailure(fallback, error);
  return respond({ error: fallback }, 500);
}

export function json(data, status = 200, headers = {}) {
  return new Response(status === 204 || status === 304 ? null : JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

export function toBase64Url(bytes) {
  const array = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // Limit arguments for large inputs without slicing the common small ones.
  let binary = "";
  for (let i = 0; i < array.length; i += 8192) {
    binary += String.fromCharCode.apply(null, array.length <= 8192 ? array : array.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function timingSafeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  let mismatch = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    // XOR coerces out-of-range NaN to zero. The length mismatch is retained above.
    mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return mismatch === 0;
}

export const hashSecret = async value => toBase64Url(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

export const isAccountName = value => typeof value === "string" && /^[a-z][a-z0-9_-]*$/.test(value);

export function clientIp(request) {
  const headers = request.headers;
  return (headers.get("EO-Connecting-IP") || headers.get("X-Real-IP") || headers.get("X-Forwarded-For") || "unknown")
    .split(",")[0].trim().slice(0, 64) || "unknown";
}

export const makeRecordId = () => toBase64Url(crypto.getRandomValues(new Uint8Array(18)));

export const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function hasJsonContentType(request) {
  return request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json";
}

export async function readBody(request, maxBytes) {
  if (Number(request.headers.get("Content-Length")) > maxBytes) throw new HttpError(413, "Request body is too large");
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) throw new HttpError(413, "Request body is too large");
  return decoder.decode(bytes);
}

export async function readJson(request) {
  try {
    const data = JSON.parse(await readBody(request, 10_240) || "{}");
    if (!isObject(data)) throw new Error();
    return data;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Invalid JSON request body");
  }
}
