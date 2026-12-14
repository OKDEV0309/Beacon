// The check a form field gets as it's typed in (Dec 2026: "validation for all forms like email and phone"), from the
// same rules the server holds the save to (./validate.js), so what the form says is what the save would say.
//
// Which check: the field's own `data-validate` (one of LIVE_RULES, or "off"), else what it is:
//   type="email"            an email address (`multiple`: several, separated by commas)
//   type="tel"              a 10-digit phone number, an extension allowed
//   name …zip               a 5-digit ZIP (or ZIP+4)
//   name …website           a website
//   name …ein               an EIN, 9 digits
//   name …state (a text box) a US state code
// Anything else: none here (the server still checks it).

import { normalizeEin } from "./csv.js";
import { parseDeliveryAddresses } from "./delivery.js";
import { rules } from "./validate.js";

export const LIVE_RULES = {
  // A project's lead delivery addresses: several, a leading "_" sending that one a link.
  delivery: (v) => {
    const { bad } = parseDeliveryAddresses(v);
    return bad.length ? `Not an email address: ${bad.slice(0, 3).join(", ")}` : null;
  },
  email: rules.email,
  emails: rules.emails,
  mailbox: rules.mailbox,
  phone: rules.phone,
  zip: rules.zip,
  website: rules.website,
  state: rules.stateCode,
  ein: (v) => (!String(v ?? "").trim() || normalizeEin(v) ? null : "An EIN is 9 digits, like 12-3456789"),
};

const BY_NAME = [
  [/(^|[_.])zip(_code)?$/i, "zip"],
  [/(^|[_.])website$/i, "website"],
  [/(^|[_.])ein$/i, "ein"],
];

/** The rule for a form control (null: none). */
export function liveRuleFor(el) {
  if (!el || !("value" in el) || el.disabled || el.readOnly) return null;
  const tag = el.tagName;
  if (tag !== "INPUT" && tag !== "TEXTAREA") return null;
  const type = (el.getAttribute("type") || "text").toLowerCase();
  if (tag === "INPUT" && !["text", "email", "tel", "search", "url"].includes(type)) return null;
  const own = el.dataset?.validate;
  if (own === "off") return null;
  if (own && LIVE_RULES[own]) return LIVE_RULES[own];
  if (type === "email") return el.multiple ? LIVE_RULES.emails : LIVE_RULES.email;
  if (type === "tel") return LIVE_RULES.phone;
  const name = el.getAttribute("name") || "";
  for (const [re, rule] of BY_NAME) if (re.test(name)) return LIVE_RULES[rule];
  if (/(^|[_.])state$/i.test(name) && tag === "INPUT" && (el.maxLength === 2 || el.maxLength === -1)) return LIVE_RULES.state;
  return null;
}

// The controls typed in (a value set by the page, such as a ZIP filled in from its city, or one an import left, isn't
// held to a rule until someone types in it; the server, too, holds only what's changed to the rules on a lead).
const typed = new WeakSet();

/** Marks a control as typed in. */
export function markTyped(el) {
  if (el) typed.add(el);
}

/** What's wrong with a control's value, or null: only once it's been typed in. */
export function liveProblem(el) {
  if (!typed.has(el)) return null;
  const rule = liveRuleFor(el);
  if (!rule) return null;
  return rule(String(el.value ?? ""), {}) ?? null;
}
