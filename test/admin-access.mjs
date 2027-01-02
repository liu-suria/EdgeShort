// Browser support and accessibility. Run with PW_CORE and CHROME as for test/perf.mjs --browser.
import assert from "node:assert/strict";
import { hostname } from "node:os";
import { startPreview } from "./preview.mjs";
import { COOKIE_NAME, createSession } from "../edge-functions/_session.js";
import { changeDomain } from "../edge-functions/_domains.js";
import { getInstallation } from "../edge-functions/_installation.js";

const { chromium } = await import(process.env.PW_CORE + "/index.mjs");
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const app = await startPreview();
const { sessionSecret } = await getInstallation(app.store);
const session = { name: COOKIE_NAME, value: await createSession(sessionSecret), url: "https://127.0.0.1/" };
const failures = [];

async function check(name, options, run, signedIn = true) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, permissions: ["clipboard-read", "clipboard-write"], ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (signedIn) await context.addCookies([session]);
  try {
    await run(page, async () => {
      await page.goto(app.origin + "/admin/");
      await page.waitForSelector(signedIn ? '[data-edit="gpt"]' : "#login-view:not([hidden])");
    });
    assert.deepEqual(errors, []);
    console.log("ok", name);
  } catch (error) { failures.push(name); console.log("not ok", name, "-", error.message.replace(/\s+/g, " ").slice(0, 400), errors); }
  await context.close();
}

// The accessibility node of the element matching a selector.
async function axNode(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  const { result } = await cdp.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
  assert.ok(result.objectId, selector + " is missing");
  const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
  return nodes[0];
}

await check("a browser without popovers still shows toasts and copies a new link", {}, async (page, open) => {
  await page.addInitScript(() => {
    for (const name of ["showPopover", "hidePopover", "togglePopover"]) delete HTMLElement.prototype[name];
    const { matches } = Element.prototype;
    Element.prototype.matches = function (selector) {
      if (selector.includes(":popover-open")) throw new SyntaxError("unsupported selector");
      return matches.call(this, selector);
    };
  });
  await open();
  await page.click("#new-link");
  await page.fill("#link-url", "https://example.org/no-popover");
  await page.fill("#link-code", "nopop");
  await page.click("#save-link");
  await page.waitForSelector('[data-edit="nopop"]');
  await page.waitForSelector("#toast", { state: "visible" });
  await page.waitForFunction(async url => await navigator.clipboard.readText() === url, app.origin + "/nopop");
  await page.waitForSelector("#toast", { state: "hidden" });
  await page.click("#api-settings");
  await page.click("#copy-prompt");
  // Nothing outside the dialog could be on top here, so the dialog shows its own toast.
  await page.waitForSelector("dialog[open] > [data-announcer].show");
  assert.ok(await page.evaluate(() => {
    const node = document.querySelector("dialog[open] [data-announcer]"), box = node.getBoundingClientRect();
    node.style.pointerEvents = "auto";
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
  }));
  await page.waitForSelector("dialog[open] > [data-announcer].sr-only", { state: "attached" });
});

await check("feedback inside an open dialog reaches assistive technology", {}, async (page, open) => {
  await open();
  await page.locator('[data-copy$="/gpt"]').click();
  await page.waitForSelector("#toast", { state: "visible" });
  const outside = await axNode(page, "#toast");
  assert.deepEqual([outside.ignored, outside.role.value], [false, "status"]);
  await page.click("#api-settings");
  await page.click("#copy-prompt");
  await page.waitForFunction(() => document.querySelector("dialog[open] > [data-announcer]")?.textContent === "已复制");
  assert.equal((await axNode(page, "#toast")).ignored, true);
  const inside = await axNode(page, "dialog[open] > [data-announcer]");
  assert.deepEqual([inside.ignored, inside.role.value], [false, "status"]);
  assert.equal(await page.evaluate(() => { const d = document.querySelector("dialog[open]"); d.scrollTop = 0; return d.scrollWidth <= d.clientWidth; }), true);
  await page.keyboard.press("Escape");
  await page.click("#api-settings");
  await page.waitForFunction(() => document.querySelector("dialog[open] > [data-announcer]").textContent === "");
});

for (const colorScheme of ["light", "dark"]) {
  await check("icons, focus and the selected tab survive high contrast, " + colorScheme, { forcedColors: "active", colorScheme }, async (page, open) => {
    await open();
    await page.mouse.move(0, 0);
    // Share of pixels in the middle of the button that differ from its background.
    async function ink(selector) {
      const box = await page.locator(selector).first().boundingBox();
      const size = 18;
      const png = await page.screenshot({ clip: { x: box.x + (box.width - size) / 2, y: box.y + (box.height - size) / 2, width: size, height: size } });
      return page.evaluate(async data => {
        const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height), context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
        let drawn = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2]) > 200) drawn++;
        }
        return drawn * 4 / pixels.length;
      }, png.toString("base64"));
    }
    for (const selector of ["#links-table .copy", "#links-table .qr-trigger"]) {
      const share = await ink(selector);
      assert.ok(share > .05 && share < .6, selector + " ink " + share);
      await page.locator(selector).first().hover();
      const hovered = await ink(selector);
      assert.ok(hovered > .05 && hovered < .6, selector + " hover ink " + hovered);
      await page.mouse.move(0, 0);
    }
    const background = selector => page.evaluate(s => getComputedStyle(document.querySelector(s)).backgroundColor, selector);
    assert.notEqual(await background("#tab-all"), await background("#tab-root"));
    await page.locator("#links-table .qr-trigger").first().focus();
    assert.equal(await background(".qr-canvas"), "rgb(255, 255, 255)");
    await page.focus("#search");
    const outline = await page.evaluate(() => { const s = getComputedStyle(document.querySelector("#search")); return [s.outlineStyle, s.outlineColor]; });
    assert.equal(outline[0], "solid");
    assert.doesNotMatch(outline[1], /, 0\)$/);
  });
}

await check("visible errors follow a language change, server text does not", {}, async (page, open) => {
  await open();
  await page.route("**/api/links?*", route => route.abort());
  await page.fill("#search", "a");
  const message = page.locator("#list-error p");
  await message.waitFor();
  assert.equal(await message.textContent(), "网络连接失败，请检查网络后重试。");
  await page.click("#language-toggle");
  assert.equal(await message.textContent(), "Network connection failed. Check your connection and try again.");
  await page.unroute("**/api/links?*");
  await page.route("**/api/links?*", route => route.fulfill({ status: 500, body: "" }));
  await page.click("#retry-links");
  await page.waitForFunction(() => document.querySelector("#list-error p").textContent.startsWith("Server error (500)"));
  await page.click("#language-toggle");
  assert.match(await message.textContent(), /^服务器错误（500）/);
  await page.unroute("**/api/links?*");
  await page.route("**/api/links?*", route => route.fulfill({ status: 503, json: { error: "literal {status}" } }));
  await page.click("#retry-links");
  await page.waitForFunction(() => document.querySelector("#list-error p").textContent === "literal {status}");
  await page.click("#language-toggle");
  assert.equal(await message.textContent(), "literal {status}");
  await page.unroute("**/api/links?*");
  await page.click("#retry-links");
  await page.waitForSelector('#links-table tr');
});

await check("sign-in errors follow a language change", {}, async (page, open) => {
  await open();
  await page.route("**/api/auth/login", route => route.abort());
  await page.fill("#password", "x");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#login-error").textContent.startsWith("网络连接失败"));
  await page.click("#language-toggle");
  assert.match(await page.textContent("#login-error"), /^Network connection failed/);
  await page.unroute("**/api/auth/login");
  await page.route("**/api/auth/login", route => route.fulfill({ json: {} }));
  await page.fill("#password", "x");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("#login-error").textContent.startsWith("Password accepted"));
  await page.click("#language-toggle");
  assert.match(await page.textContent("#login-error"), /^密码验证成功/);
  await page.route("**/api/auth/session?*", route => route.fulfill({ json: { needsSetup: true } }));
  await page.reload();
  await page.fill("#setup-name", "owner");
  await page.fill("#setup-password", "a");
  await page.fill("#setup-confirm", "b");
  await page.click("#setup-form button");
  assert.equal(await page.textContent("#setup-error"), "两次输入的密码不一致");
  await page.click("#language-toggle");
  assert.equal(await page.textContent("#setup-error"), "The passwords do not match");
}, false);

const hostnameLabel = "a".repeat(42);
await changeDomain(app.store, "gome", { action: "configure", hostname: [hostnameLabel, hostnameLabel, hostnameLabel, "localhost"].join(".") },
  { username: "admin", role: "admin" }, app.origin);
for (const width of [1440, 1280, 1024, 768, 390, 320]) {
  await check("a long brand hostname keeps its QR code on screen at " + width, { viewport: { width, height: 850 } }, async (page, open) => {
    await open();
    await page.click("#tab-group-gome");
    await page.waitForSelector("#group-entry .qr-trigger");
    await page.waitForSelector('[data-edit="gome/summer"]');
    const fits = where => page.evaluate(() => {
      const open = [...document.querySelectorAll(".qr-popover")].filter(node => node.checkVisibility({ visibilityProperty: true })).map(node => node.getBoundingClientRect());
      return { page: document.documentElement.scrollWidth <= innerWidth, open: open.length, inside: open.every(box => box.left >= 0 && box.right <= innerWidth) };
    }).then(result => assert.deepEqual(result, { page: true, open: 1, inside: true }, where));
    for (const trigger of [page.locator("#group-entry .qr-trigger").first(), page.locator("#links-table .qr-trigger").first()]) {
      await trigger.focus();
      await fits("focus");
      await page.keyboard.press("Escape");
      await trigger.click();
      await fits("click");
      await page.setViewportSize({ width: width - 40 > 320 ? width - 40 : 320, height: 850 });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await fits("resize");
      await page.keyboard.press("Escape");
      await page.evaluate(() => document.activeElement.blur());
      await page.mouse.move(0, 0);
      await page.setViewportSize({ width, height: 850 });
    }
  });
}

console.log(hostname(), "Chromium", browser.version());
await browser.close();
await app.close();
assert.deepEqual(failures, []);
