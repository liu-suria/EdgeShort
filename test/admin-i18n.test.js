import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { getLanguage, locale, localError, setLanguage, t, translations } from "../admin/i18n.js";

const admin = new URL("../admin/", import.meta.url);
const html = await readFile(new URL("index.html", admin), "utf8");
const scripts = (await Promise.all((await readdir(admin))
  .filter(file => file.endsWith(".js") && !["i18n.js", "qrcode.min.js"].includes(file))
  .map(file => readFile(new URL(file, admin), "utf8")))).join("\n");
const keys = Object.keys(translations.zh);

test("both languages define the same keys and placeholders", () => {
  assert.deepEqual(Object.keys(translations.en), keys);
  const placeholders = text => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const key of keys) {
    assert.ok(translations.zh[key] && translations.en[key], key);
    assert.deepEqual(placeholders(translations.en[key]), placeholders(translations.zh[key]), key);
  }
});

test("every referenced key exists and every key is referenced", () => {
  const marked = Array.from(html.matchAll(/data-i18n(?:-\w+)?="(\w+)"/g), match => match[1]);
  const called = Array.from(scripts.matchAll(/\b(?:t|localError)\("(\w+)"/g), match => match[1]);
  for (const key of [...marked, ...called]) assert.ok(keys.includes(key), key);
  const quoted = new Set([...marked, ...Array.from(scripts.matchAll(/"(\w+)"/g), match => match[1])]);
  for (const key of keys) assert.ok(quoted.has(key), key + " is unused");
});

test("static markup matches the default language", () => {
  for (const [, key, text] of html.matchAll(/data-i18n="(\w+)"[^>]*>([^<]*)</g)) assert.equal(text, translations.zh[key], key);
});

test("language selection drives interpolation and locale", () => {
  setLanguage("en");
  assert.equal(t("linkCount", { count: 3 }), "3 links");
  assert.equal(t("linkCount"), " links");
  assert.equal(t("missing_key"), "missing_key");
  assert.equal(locale(), "en-US");
  setLanguage("fr");
  assert.equal(getLanguage(), "zh");
  assert.equal(t("pageNumber", { n: 2 }), "第 2 页");
  assert.equal(locale(), "zh-CN");
});

test("client errors keep their key and values for a later language", () => {
  setLanguage("zh");
  const error = localError("requestFailed", { status: 418 });
  assert.equal(error.message, "请求失败（418）");
  setLanguage("en");
  assert.equal(t(error.i18n.key, error.i18n.values), "Request failed (418)");
});
