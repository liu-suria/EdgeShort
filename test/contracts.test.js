import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { shortLinkErrorPage } from "../edge-functions/_error-page.js";
import {
  CODE_PATTERN, GROUP_PATTERN, MAX_CODE_LENGTH, MAX_EXPIRY_DAYS, MAX_TITLE_LENGTH, MAX_URL_LENGTH,
} from "../edge-functions/_link-model.js";
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_OFFSET } from "../edge-functions/_link-page.js";
import { tools } from "../edge-functions/_mcp-tools.js";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");
const spec = JSON.parse(await read("admin/openapi.json"));
const admin = await read("admin/index.html");

function input(id, attribute) {
  const element = admin.match(new RegExp(`<input [^>]*id="${id}"[^>]*>`))?.[0];
  const value = element?.match(new RegExp(`\\b${attribute}="([^"]+)"`))?.[1];
  assert.ok(value, id + " missing " + attribute);
  return value;
}

test("admin and OpenAPI constraints follow the link model", () => {
  const schemas = spec.components.schemas;
  for (const [id, pattern] of [["link-code", CODE_PATTERN], ["group-name", GROUP_PATTERN]]) {
    assert.equal(Number(input(id, "maxlength")), MAX_CODE_LENGTH);
    assert.equal("^" + input(id, "pattern").replaceAll("\\-", "-") + "$", pattern.source);
  }
  assert.equal(Number(input("link-title", "maxlength")), MAX_TITLE_LENGTH);
  for (const id of ["link-expires-at", "group-days"]) {
    assert.equal(input(id, "min"), "1");
    assert.equal(input(id, "step"), "1");
    assert.equal(Number(input(id, "max")), MAX_EXPIRY_DAYS);
  }
  for (const path of Object.values(spec.paths)) {
    for (const { name, schema } of path.parameters ?? []) {
      assert.equal(schema.pattern, name === "code" ? CODE_PATTERN.source : GROUP_PATTERN.source);
    }
  }
  for (const key of ["NewLink", "LinkUpdate", "NewGroup", "GroupUpdate"]) {
    const fields = schemas[key].properties;
    const days = fields.expiresAt.oneOf.find(item => item.type === "integer");
    assert.equal(days.minimum, 1);
    assert.equal(days.maximum, MAX_EXPIRY_DAYS);
    if (fields.url) {
      assert.equal(fields.code.pattern, CODE_PATTERN.source);
      assert.equal(fields.group.oneOf.find(item => item.pattern).pattern, GROUP_PATTERN.source);
      assert.equal(fields.url.maxLength, MAX_URL_LENGTH);
      assert.equal(fields.title.maxLength, MAX_TITLE_LENGTH);
    }
  }
  assert.equal(schemas.NewGroup.properties.name.pattern, GROUP_PATTERN.source);
  assert.equal(schemas.GroupUpdate.properties.defaultCode.oneOf.find(item => item.pattern).pattern, CODE_PATTERN.source);
});

test("MCP and OpenAPI describe the same link query", () => {
  assert.equal(spec.openapi, "3.1.0");
  assert.equal(spec.servers[0].url, "/api/v1");
  const rest = Object.fromEntries(spec.paths["/links"].get.parameters.map(p => [p.name, p.schema]));
  const mcp = tools.find(tool => tool.name === "list_links").inputSchema.properties;
  assert.deepEqual(Object.keys(mcp).sort(), Object.keys(rest).sort());
  for (const [name, schema] of Object.entries(rest)) {
    for (const field of ["type", "minimum", "maximum", "enum"]) {
      assert.deepEqual(mcp[name][field], schema[field], name + "." + field);
    }
  }
  assert.equal(rest.limit.default, DEFAULT_LIMIT);
  assert.equal(rest.limit.maximum, MAX_LIMIT);
  assert.equal(rest.offset.maximum, MAX_OFFSET);
});

function palettes(text) {
  return Array.from(text.matchAll(/:root\s*\{([^}]+)\}/g), ([, rule]) =>
    Object.fromEntries(Array.from(rule.matchAll(/--([\w-]+):\s*(#[\da-f]+)/gi), ([, name, color]) => [name, color])));
}

test("standalone error pages inherit landing colors, escape codes and never cache failures", async () => {
  const landing = palettes(await read("index.html"));
  assert.equal(landing.length, 2);
  const [light] = landing;
  const [dashboard] = palettes(await read("admin/style.css"));
  for (const token of ["bg", "accent", "accent-soft", "line"]) assert.equal(dashboard[token], light[token]);
  assert.equal(dashboard.surface, light.card);
  assert.equal(dashboard.text, light.ink);
  assert.equal(dashboard["accent-end"], light["accent-2"]);
  for (const [kind, status] of [["invalid", 404], ["missing", 404], ["expired", 410], ["error", 503]]) {
    const response = shortLinkErrorPage(kind, "<script>");
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("retry-after"), status === 503 ? "5" : null);
    const html = await response.text();
    assert.match(html, /&lt;script&gt;/);
    assert.doesNotMatch(html, /<script>/);
    const themes = palettes(html);
    assert.equal(themes.length, landing.length);
    for (const [i, theme] of themes.entries()) {
      for (const token of ["bg", "card", "ink", "muted", "line", "accent", "accent-soft"]) {
        assert.ok(landing[i][token]);
        assert.equal(theme[token], landing[i][token]);
      }
    }
  }
});

test("text and primary buttons meet WCAG AA in both themes", async () => {
  const luminance = color => color.match(/[\da-f]{2}/gi).map(hex => parseInt(hex, 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
  const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + .05) / (low + .05);
  };
  const html = await shortLinkErrorPage("missing", "x").text();
  for (const [name, text, surface, ink, extra] of [
    ["landing", await read("index.html"), "card", "ink", ["leaf"]],
    ["error", html, "card", "ink", []],
    ["admin", await read("admin/style.css"), "surface", "text", ["success", "danger"]],
  ]) {
    const [light, dark] = palettes(text);
    for (const [theme, colors] of [["light", light], ["dark", { ...light, ...dark }]]) {
      for (const color of [ink, "muted", "accent", ...extra]) {
        for (const ground of ["bg", surface]) {
          const ratio = contrast(colors[color], colors[ground]);
          assert.ok(ratio >= 4.5, [name, theme, color, ground, ratio.toFixed(2)].join(" "));
        }
      }
      assert.ok(contrast(colors.accent, colors["accent-soft"]) >= 4.5, name + " " + theme + " accent-soft");
      for (const fill of ["fill", "fill-hover"]) if (colors[fill]) assert.ok(contrast("#ffffff", colors[fill]) >= 4.5, name + " " + fill);
      if (colors.hover) assert.ok(contrast(colors.muted, colors.hover) >= 4.5, name + " " + theme + " muted on hover");
    }
  }
});

test("Makers preserves security headers and uncached management HTML", async () => {
  const config = JSON.parse(await read("edgeone.json"));
  const headers = path => new Headers(config.headers.find(rule => rule.source === path).headers.map(h => [h.key, h.value]));
  const site = headers("/*");
  assert.equal(site.get("X-Content-Type-Options"), "nosniff");
  assert.equal(site.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.equal(site.get("X-Frame-Options"), "DENY");
  assert.equal(site.get("Permissions-Policy"), "camera=(), microphone=(), geolocation=()");
  for (const path of ["/admin/", "/admin/index.html"]) assert.equal(headers(path).get("Cache-Control"), "no-store");
});
