import assert from "node:assert/strict";
import test from "node:test";
import { escapeHtml, formatDate, formatDateTime, formatNumber, remainingDays } from "../admin/format.js";
import { setLanguage } from "../admin/i18n.js";

// Local time, so the expected calendar date holds in every time zone.
const at = new Date(2026, 2, 9, 12, 30).toISOString();

test("absent and invalid times never become the epoch", () => {
  for (const language of ["zh", "en"]) {
    setLanguage(language);
    for (const value of [null, undefined, "", "not a date"]) {
      assert.equal(formatDate(value), "—");
      assert.equal(formatDateTime(value), "—");
      assert.equal(remainingDays(value), "");
    }
  }
});

test("dates and numbers follow the selected language, reusing formatters", context => {
  setLanguage("en");
  assert.equal(formatDate(at), "Mar 9, 2026");
  assert.equal(formatNumber(1234567), "1,234,567");
  setLanguage("zh");
  assert.equal(formatDate(at), "2026年3月9日");
  formatNumber(1);
  const dates = context.mock.method(Intl, "DateTimeFormat"), numbers = context.mock.method(Intl, "NumberFormat");
  for (const language of ["zh", "en", "zh"]) {
    setLanguage(language);
    formatDate(at); formatNumber(1);
  }
  assert.equal(dates.mock.callCount() + numbers.mock.callCount(), 0);
  for (const value of [undefined, null, "", "x"]) assert.equal(formatNumber(value), "0");
});

test("remaining days round up and stay submittable", context => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const after = ms => new Date(Date.parse(at) + ms).toISOString();
  assert.equal(remainingDays(after(3 * 86_400_000)), "3");
  assert.equal(remainingDays(after(2 * 86_400_000 + 1)), "3");
  assert.equal(remainingDays(after(-86_400_000)), "1");
});

test("markup characters are escaped in text and quoted attributes", () => {
  assert.equal(escapeHtml(`<a href="x" title='y'>&`), "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;");
  assert.equal(escapeHtml(7), "7");
});
