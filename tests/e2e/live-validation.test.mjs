/**
 * Forms checked as they're typed in (Dec 2026: "validation for all forms like email and phone and so on"): an email,
 * a phone, a ZIP, a website, a project's delivery addresses, said under the field on leaving it, held to the same
 * rules the save is, gone as soon as it's put right; a field not typed in isn't held to it; and the save still
 * comes back with every message (the server's word stands).
 *
 *   npm run test:e2e
 */
import { check, finish, section, sleep, until } from "../support/assert.mjs";
import { launchBrowser } from "../support/browser.mjs";

const browser = await launchBrowser();
// The message under a field, and whether the field is marked wrong.
const said = (page, sel) => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); const f = el?.closest('[data-live-invalid], div');
  return el ? { msg: el.closest('.flex.flex-col')?.querySelector('[data-field-error]')?.textContent ?? null, invalid: el.getAttribute('aria-invalid') } : null; })()`);
const leave = (page, sel) => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.blur(); return true; })()`);
const type = async (page, sel, value) => { await page.fill(sel, value); await leave(page, sel); await sleep(150); };

try {
  const admin = await (await browser.newContext({ as: "admin@beacon.test" })).newPage({ width: 1440, height: 950 });

  section("A new user");
  await admin.go("/users", 4000);
  await admin.click("button", "Add user");
  await until(() => admin.ev(`!!document.querySelector('[role=dialog] input[name="email"]')`));
  const EMAIL = '[role=dialog] input[name="email"]', PHONE = '[role=dialog] input[name="phone"]', MOBILE = '[role=dialog] input[name="mobile"]';
  await leave(admin, EMAIL);
  check("a field left blank, not typed in: nothing said yet", (await said(admin, EMAIL))?.msg === null, JSON.stringify(await said(admin, EMAIL)));
  await type(admin, EMAIL, "kim@example");
  check("an email that isn't one: said on leaving it, the field marked", (await said(admin, EMAIL))?.msg === "Enter a valid email address"
    && (await said(admin, EMAIL))?.invalid === "true", JSON.stringify(await said(admin, EMAIL)));
  await admin.fill(EMAIL, "kim@example.com");
  await sleep(150);
  check("…gone as soon as it's put right, before leaving it", (await said(admin, EMAIL))?.msg === null && (await said(admin, EMAIL))?.invalid !== "true",
    JSON.stringify(await said(admin, EMAIL)));
  await type(admin, PHONE, "602-555");
  check("a phone number short of 10 digits: said", /10-digit phone number/.test((await said(admin, PHONE))?.msg ?? ""), JSON.stringify(await said(admin, PHONE)));
  await type(admin, MOBILE, "602-555-0100 x12");
  check("…one with an extension: fine", (await said(admin, MOBILE))?.msg === null, JSON.stringify(await said(admin, MOBILE)));

  section("The save still has the last word");
  await admin.fill(EMAIL, "");
  await admin.click("[role=dialog] button[type=submit]", "Create account");
  const after = await until(async () => {
    const all = await admin.ev("[...document.querySelectorAll('[role=dialog] [data-field-error]')].map((e) => e.textContent)");
    return all?.some((t) => /required/i.test(t)) ? all : null;
  }, { timeout: 8000 });
  check("saved with a bad phone and no email: the server says both (the save isn't stopped short)",
    Boolean(after) && after.some((t) => /10-digit phone/.test(t)) && after.some((t) => /required/i.test(t)), JSON.stringify(after));
  await admin.key("Escape");

  section("A new client: ZIP and website");
  await admin.go("/clients", 4000);
  await admin.ev("document.querySelector('[data-new-client]').click(); true");
  await until(() => admin.ev(`!!document.querySelector('[role=dialog] input[name="zip"]')`));
  const ZIP = '[role=dialog] input[name="zip"]', SITE = '[role=dialog] input[name="website"]';
  await type(admin, ZIP, "8500");
  check("a ZIP of 4 digits: said", /5-digit ZIP/.test((await said(admin, ZIP))?.msg ?? ""), JSON.stringify(await said(admin, ZIP)));
  await type(admin, ZIP, "85004");
  check("…5: fine", (await said(admin, ZIP))?.msg === null);
  await type(admin, SITE, "acme");
  check("a website without its .com: said", /Enter a website/.test((await said(admin, SITE))?.msg ?? ""), JSON.stringify(await said(admin, SITE)));
  await type(admin, SITE, "www.acme.com");
  check("…www.acme.com: fine", (await said(admin, SITE))?.msg === null);
  await admin.key("Escape");

  section("A new project: its delivery addresses");
  await admin.go("/projects", 4000);
  await admin.click("button", "New project");
  await until(() => admin.ev(`!!document.querySelector('[role=dialog] input[name="email"]')`));
  const TO = '[role=dialog] input[name="email"]';
  await type(admin, TO, "kim@acme.com, jacob at capital");
  check("one address of two not an address: named", /Not an email address: jacob, at, capital/.test((await said(admin, TO))?.msg ?? ""), JSON.stringify(await said(admin, TO)));
  await type(admin, TO, "kim@acme.com, _jacob@capital.com");
  check("…both addresses (a link to one): fine", (await said(admin, TO))?.msg === null);
  await admin.key("Escape");
} finally {
  browser.close();
}
finish("live validation");
