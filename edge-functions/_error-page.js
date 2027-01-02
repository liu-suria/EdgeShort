const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

// One entry per failure a visitor can meet. `status` is the HTTP status sent.
const KINDS = {
  invalid: { status: 404, badge: "链接无效", icon: "M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7M4 4l16 16", title: "这个链接地址不对", message: "短码里有不能识别的字符，或者复制时少了几位。请回到分享者那里，再要一次完整的链接。" },
  missing: { status: 404, badge: "链接不存在", icon: "M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm5 12 4.5 4.5M8.5 11h5", title: "没有找到这个链接", message: "它可能已被删除、改了短码，或者从来没有创建过。" },
  expired: { status: 410, badge: "链接已过期", icon: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17ZM12 7.5V12l3 2", title: "这个链接已经过期", message: "它的有效期已经结束。请向分享者索取新的链接。" },
  error: { status: 503, badge: "暂时无法访问", icon: "M12 4 2.8 19.5h18.4L12 4Zm0 6v4.5m0 2.5v.01", title: "链接暂时打不开", message: "服务刚刚开了个小差，不是你的问题。请稍等几秒再刷新。" },
};

const LOGO = `<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle cx="16" cy="18" r="11" fill="#f2762e"/><path d="M16 7c-3 0-5 1.600-6 3 2-.4 4 .2 6 1 2-.8 4-1.400 6-1-1-1.400-3-3-6-3Z" fill="#6f8f3a"/><path d="M16 5v4" stroke="#4d6a24" stroke-width="2" stroke-linecap="round"/></svg>`;

const STYLE = `:root{color-scheme:light dark;--bg:#faf7f2;--card:#fffefc;--ink:#2b1f17;--muted:#6e5d50;--line:#ebe4da;--accent:#c2420d;--accent-soft:#fdf0e6;--shadow:0 1px 2px rgba(60,35,15,.05),0 24px 56px -12px rgba(60,35,15,.14);font-family:ui-sans-serif,system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
@media(prefers-color-scheme:dark){:root{--bg:#171210;--card:#1f1916;--ink:#f5eee6;--muted:#b5a598;--line:#362c26;--accent:#ff9152;--accent-soft:#38221a;--shadow:0 1px 2px rgba(0,0,0,.3),0 24px 56px -12px rgba(0,0,0,.5)}}
*{box-sizing:border-box}body{min-height:100vh;margin:0;display:grid;place-items:center;padding:24px;color:var(--ink);background:radial-gradient(900px 360px at 50% -120px,var(--accent-soft),transparent) no-repeat,var(--bg);-webkit-font-smoothing:antialiased}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.card{width:min(100%,480px);border:1px solid var(--line);border-radius:22px;background:var(--card);box-shadow:var(--shadow)}
.body{padding:clamp(28px,7vw,44px)}.brand{display:flex;align-items:center;gap:8px;font-weight:700}
.icon{display:block;width:32px;height:32px;margin-top:40px;fill:none;stroke:var(--accent);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
h1{margin:16px 0 10px;font-size:clamp(25px,6vw,30px);line-height:1.2;letter-spacing:-.02em;text-wrap:balance}
p{margin:0;max-width:30em;color:var(--muted);font-size:15px;line-height:1.75;text-wrap:pretty}
.code{display:inline-block;max-width:100%;margin-top:20px;padding:8px 12px;border-radius:10px;background:var(--bg);font:500 14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
.foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px clamp(28px,7vw,44px);border-top:1px solid var(--line);color:var(--muted);font-size:13px}.foot a{display:inline-flex;min-height:44px;align-items:center;color:var(--accent);font-weight:600;text-decoration:none}`;

export function shortLinkErrorPage(kind, code) {
  const info = KINDS[kind] || KINDS.error;
  const shown = code ? `/${escapeHtml(String(code).slice(0, 40))}` : "";
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#faf7f2"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#171210"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="48x48"><title>${escapeHtml(info.badge)} · 柿柿短链</title><style>${STYLE}</style></head>
<body><main class="card"><div class="body"><div class="brand">${LOGO}<span>柿柿短链</span></div><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${info.icon}"/></svg><h1>${escapeHtml(info.title)}</h1><p>${escapeHtml(info.message)}</p>${shown ? `<div class="code">${shown}</div>` : ""}</div><div class="foot"><span>错误代码 ${info.status}</span><a href="/">回到首页</a></div></main></body></html>`;
  return new Response(html, { status: info.status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...(info.status === 503 ? { "Retry-After": "5" } : {}) } });
}
