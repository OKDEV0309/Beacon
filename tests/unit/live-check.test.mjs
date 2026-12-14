#!/usr/bin/env node
/**
 * Unit tests for the checks forms make as they're typed in (Dec 2026): which rule a field gets (from its type, its
 * name, or its own data-validate), only once it's been typed in, and the rules new with them (website, several
 * emails, a project's delivery addresses, a campaign type's Email, Phone and Website fields).
 */
import assert from "node:assert/strict";
import { LIVE_RULES, liveProblem, liveRuleFor, markTyped } from "../../src/lib/live-check.js";
import { rules, schemas, validate } from "../../src/lib/validate.js";
import { customFromForm, CUSTOM_TYPES } from "../../src/lib/campaign-types.js";

// A stand-in for a form control.
const el = ({ tag = "INPUT", type, name = "", value = "", validate: v, multiple = false, maxLength = -1, disabled = false } = {}) => ({
  tagName: tag, value, multiple, maxLength, disabled, readOnly: false,
  dataset: v ? { validate: v } : {},
  getAttribute: (k) => (k === "type" ? type ?? null : k === "name" ? name : null),
});

// Which rule.
assert.equal(liveRuleFor(el({ type: "email" })), LIVE_RULES.email);
assert.equal(liveRuleFor(el({ type: "email", multiple: true })), LIVE_RULES.emails);
assert.equal(liveRuleFor(el({ type: "tel", name: "dm_mobile" })), LIVE_RULES.phone);
assert.equal(liveRuleFor(el({ name: "zip" })), LIVE_RULES.zip);
assert.equal(liveRuleFor(el({ name: "office_zip" })), LIVE_RULES.zip);
assert.equal(liveRuleFor(el({ name: "website" })), LIVE_RULES.website);
assert.equal(liveRuleFor(el({ name: "ein" })), LIVE_RULES.ein);
assert.equal(liveRuleFor(el({ name: "state", maxLength: 2 })), LIVE_RULES.state);
assert.equal(liveRuleFor(el({ name: "email", validate: "delivery" })), LIVE_RULES.delivery);
assert.equal(liveRuleFor(el({ type: "email", validate: "off" })), null, "turned off");
assert.equal(liveRuleFor(el({ name: "company_name" })), null, "nothing to check");
assert.equal(liveRuleFor(el({ type: "hidden", name: "zip" })), null, "a hidden one isn't typed in");
assert.equal(liveRuleFor(el({ type: "number", name: "zip" })), null);
assert.equal(liveRuleFor(el({ tag: "SELECT", name: "state" })), null);
assert.equal(liveRuleFor(el({ type: "email", disabled: true })), null);
assert.equal(liveRuleFor(el({ name: "zipper_count" })), null, "zip only as the whole word at the end");

// Only once typed in.
const imported = el({ type: "email", value: "not an email" });
assert.equal(liveProblem(imported), null, "left as it was: not held to it");
markTyped(imported);
assert.equal(liveProblem(imported), "Enter a valid email address");
imported.value = "kim@example.com";
assert.equal(liveProblem(imported), null);
const phone = el({ type: "tel", value: "602-555-01" });
markTyped(phone);
assert.match(liveProblem(phone), /10-digit phone/);
phone.value = "602-555-0100 x203";
assert.equal(liveProblem(phone), null);
const blank = el({ type: "email", value: "  " });
markTyped(blank);
assert.equal(liveProblem(blank), null, "blank: the required check is the server's");

// The website rule.
for (const ok of ["example.com", "www.example.com", "https://www.example.com/about?x=1", "http://shop.example.co.uk", "example.io:8080/a"]) {
  assert.equal(rules.website(ok), null, ok);
}
for (const bad of ["N/A", "example", "exa mple.com", "http://", "mailto:a@b.com", "https://localhost"]) {
  assert.ok(rules.website(bad), bad);
}

// Several emails; a project's delivery addresses.
assert.equal(rules.emails("a@b.com, c@d.org; e@f.net"), null);
assert.equal(rules.emails("a@b.com, nope"), "Not an email address: nope");
assert.equal(LIVE_RULES.delivery("a@b.com, _c@d.org"), null, "a leading _ sends a link");
assert.match(LIVE_RULES.delivery("a@b.com, oops"), /oops/);

// EIN and ZIP.
assert.equal(LIVE_RULES.ein("12-3456789"), null);
assert.ok(LIVE_RULES.ein("12-345"));
assert.equal(LIVE_RULES.zip("85004"), null);
assert.equal(LIVE_RULES.zip("85004-1234"), null);
assert.ok(LIVE_RULES.zip("8500"));

// The schemas that gained them: a lead's, a client's and a client's branding website; a project's ZIP.
assert.ok(validate({ company_name: "X", website: "not a site" }, schemas.lead).errors.website);
assert.equal(validate({ company_name: "X", website: "example.com" }, schemas.lead).errors.website, undefined);
assert.ok(validate({ name: "X", website: "nope" }, schemas.company).errors.website);
assert.ok(validate({ website: "nope" }, schemas.branding).errors.website);
assert.ok(validate({ name: "P", zip: "123" }, schemas.project).errors.zip);
assert.equal(validate({ name: "P", zip: "85004" }, schemas.project).errors.zip, undefined);

// A campaign type's Email, Phone and Website fields.
for (const k of ["email", "phone", "website"]) assert.ok(CUSTOM_TYPES.some(([t]) => t === k), k);
const fields = [{ id: "f1", label: "IT Email", type: "email" }, { id: "f2", label: "Help Desk", type: "phone" }, { id: "f3", label: "Portal", type: "website" }];
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
assert.deepEqual(customFromForm(fields, form({ "custom.f1": "it@acme.com", "custom.f2": "602-555-0100", "custom.f3": "acme.com" })).values,
  { f1: "it@acme.com", f2: "602-555-0100", f3: "acme.com" });
assert.deepEqual(customFromForm(fields, form({ "custom.f1": "it@acme" })), { error: "IT Email: enter a valid email address", field: "custom.f1" });
assert.equal(customFromForm(fields, form({ "custom.f2": "555-0100" })).field, "custom.f2");
assert.equal(customFromForm(fields, form({ "custom.f3": "acme" })).field, "custom.f3");
assert.deepEqual(customFromForm(fields, form({ "custom.f1": "" })).values, { f1: null }, "blank clears it");

console.log("live-check: all passed");
