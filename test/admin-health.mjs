// Run with PW_CORE and CHROME as for test/perf.mjs --browser.
import assert from "node:assert/strict";
import { createAccount } from "../cloud-functions/_users.js";
import { issueApiKey } from "../edge-functions/_api-keys.js";
import { startPreview } from "./preview.mjs";
import { COOKIE_NAME, createSession } from "../edge-functions/_session.js";
import { getInstallation } from "../edge-functions/_installation.js";

const { chromium } = await import(process.env.PW_CORE + "/index.mjs");
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const app = await startPreview();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], reads = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", req => {
    if (req.method() === "GET") reads.push(new URL(req.url()).pathname + new URL(req.url()).search);
  });
  const { sessionSecret } = await getInstallation(app.store);
  await page.context().addCookies([{ name: COOKIE_NAME, value: await createSession(sessionSecret), url: "https://127.0.0.1/" }]);
  page.on("dialog", dialog => dialog.accept());
  await page.goto(app.origin + "/admin/");
  await page.waitForSelector('[data-edit="gpt"]');
  const check = (ok, name) => { if (!ok) errors.push(name); };
  const qr = page.locator(".qr-trigger").first();
  await qr.focus();
  await page.waitForSelector(".qr-canvas canvas", { state: "attached" });
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  check(!await page.locator(".qr-popover").first().isVisible(), "QR stayed open");
  await page.click("#api-settings");
  await page.waitForSelector(".api-key-empty");
  const pairId = "0123456789abcdef";
  await page.route("**/api/device/authorize", async route => {
    if (route.request().postDataJSON().action === "approve") {
      await issueApiKey(app.store, "admin", "paired", { deviceId: pairId });
    }
    await route.fulfill({ json: { pairId, role: "admin", clientName: "paired", username: "admin" } });
  });
  await page.fill("#pair-code", "ABCD-EFGH");
  await page.click("#pair-form button");
  await page.click("#approve-pair");
  await page.waitForSelector('[data-revoke-api-key="' + pairId + '"]');
  check(reads.includes("/api/api-keys?id=" + pairId), "device ID lookup missing");
  await page.click("#manual-key summary");
  await page.fill("#api-key-name", "audit");
  await page.click("#generate-api-key");
  await page.click('[data-revoke-api-key]:not([data-revoke-api-key="' + pairId + '"])');
  await page.waitForSelector(".api-key-status.revoked");
  check(reads.filter(path => path === "/api/api-keys").length === 1, "key rescan");
  await page.keyboard.press("Escape");
  await createAccount(app.store, { username: "audit-return", password: "preview-only" });
  await page.click("#users-button");
  async function disableWhileSwitching(accountPath, afterSwitch) {
    const accountGate = Promise.withResolvers();
    await page.route(accountPath, async route => {
      const response = await route.fetch();
      await accountGate.promise;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.uncheck("#account-enabled");
    const pendingAccount = page.waitForRequest(accountPath);
    await page.click("#save-user");
    await pendingAccount;
    await page.selectOption("#managed-user", "");
    await afterSwitch();
    const accountDone = page.waitForResponse(accountPath);
    accountGate.resolve();
    await (await accountDone).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const returningPath = "**/api/users/audit-return";
  await page.selectOption("#managed-user", "audit-return");
  await disableWhileSwitching(returningPath, () => page.selectOption("#managed-user", "audit-return"));
  assert.equal(await page.isChecked("#account-enabled"), true);
  await page.check('#account-groups input[value="gome"]');
  const staleSave = page.waitForResponse(returningPath);
  await page.click("#save-user");
  const conflict = await staleSave;
  const stored = await app.store.get("users/audit-return.json");
  assert.deepEqual({
    sent: conflict.request().postDataJSON().revision, status: conflict.status(),
    revision: stored.revision, enabled: stored.enabled, groups: stored.groups,
  }, { sent: 1, status: 409, revision: 2, enabled: false, groups: [] });
  await page.selectOption("#managed-user", "");
  await page.fill("#account-name", "audit");
  await page.fill("#account-password", "preview-only");
  await page.click("#save-user");
  await page.waitForFunction(() => document.querySelector("#managed-user").value === "audit");
  check(reads.filter(path => path === "/api/users").length === 1, "user rescan");
  const accountPath = "**/api/users/audit";
  await disableWhileSwitching(accountPath, () => page.fill("#account-name", "draft"));
  check(await page.inputValue("#account-name") === "draft", "account draft overwritten");
  await page.selectOption("#managed-user", "audit");
  check(!await page.isChecked("#account-enabled"), "saved account missing");
  await page.check("#account-enabled");
  const accountRetry = page.waitForResponse(accountPath);
  await page.click("#save-user");
  const accountReply = await accountRetry;
  check(accountReply.ok() && accountReply.request().postDataJSON().revision === 2, "stale account revision");
  await page.keyboard.press("Escape");
  await page.click('[data-delete="gome/winter"]');
  await page.waitForSelector('[data-delete="gome/winter"]', { state: "detached" });
  check(!reads.some(path => path.startsWith("/api/links?")), "delete rescan");
  let release, patch;
  const barrier = new Promise(resolve => { release = resolve; });
  await page.route("**/api/links/gpt", async route => {
    patch = route.request().postDataJSON();
    const response = await route.fetch();
    await barrier;
    await route.fulfill({ response });
  });
  await page.click('[data-edit="gpt"]');
  await page.fill("#link-title", "changed");
  const sent = page.waitForRequest(req => req.method() === "PATCH");
  await page.click("#save-link");
  await sent;
  await page.keyboard.press("Escape");
  await page.click('[data-edit="gome/summer"]');
  const done = page.waitForResponse("**/api/links/gpt");
  release();
  const saved = (await (await done).json()).link;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  check(patch.expectedUpdatedAt === null, "legacy revision missing");
  check(await page.isVisible("#link-dialog") && await page.isEnabled("#save-link"), "stale dialog completion");
  await page.keyboard.press("Escape");
  await page.unroute("**/api/links/gpt");
  await page.click('[data-edit="gpt"]');
  check(await page.inputValue("#link-title") === saved.title, "saved link missing");
  await page.fill("#link-title", "changed again");
  const retry = page.waitForResponse("**/api/links/gpt");
  await page.click("#save-link");
  const reply = await retry;
  check(reply.ok() && reply.request().postDataJSON().expectedUpdatedAt === saved.updatedAt, "stale link revision");
  await page.keyboard.press("Escape");
  await page.route("**/api/links?*", route => route.fulfill({ json: { links: [], groups: [], nextCursor: "more" } }));
  await page.fill("#search", "zzzz");
  await page.waitForSelector("#next-page:enabled");
  check(!await page.isVisible("#no-match") && await page.isVisible("#partial-page"), "false zero matches");
  await page.route("**/api/links?*", route => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await page.click("#next-page");
  await failed;
  await page.waitForSelector("#loading-state", { state: "hidden" });
  check(await page.isVisible("#list-error") && !await page.isVisible("#empty-state") && !await page.isVisible("#no-match"), "false empty state");
  await page.unroute("**/api/links?*");
  await page.fill("#search", "");
  await page.waitForSelector('[data-edit="gpt"]');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 850 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "overflow " + width);
  }
  console.log("Chromium", browser.version(), errors);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await app.close();
}
