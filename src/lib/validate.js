// Form validation shared by the server actions (authoritative) and the client
// forms (instant feedback). Dependency-free so it runs in both places.
//
//   const { ok, errors } = validate(values, schema);
//   schema = { field: [rule, rule, ...] }
//
// Every rule except `required` passes on an empty value, so optional fields
// only get checked when the user actually typed something.

import { normalizeEin, normalizeState } from "./csv.js";
import { EMAIL_LIMITS, isMailbox } from "./email.js";
import { TEXT_LIMIT } from "./texts.js";
import { PHONE_EXTENSION } from "./format.js";
import { POLICY_LINES } from "./coverage.js";
import { parseDeliveryAddresses } from "./delivery.js";
import { parsePeriodDays } from "./pay.js";
import { MAX_PRODUCERS, MIN_EMPLOYEES_MAX, QUOTE_MIN_TIMES, QUOTE_TIMES } from "./project-info.js";

/** The most a lead's client notes hold: an old list's can be years of them (Dec 2026; 2,000 until then), and a result is saved with them. */
export const CLIENT_NOTE_MAX = 10000;

const str = (v) => (v == null ? "" : String(v).trim());
const empty = (v) => str(v) === "";

export const rules = {
  required:
    (msg = "Required") =>
    (v) =>
      empty(v) ? msg : null,

  max:
    (n) =>
    (v) =>
      !empty(v) && str(v).length > n ? `Must be ${n} characters or fewer` : null,

  min:
    (n) =>
    (v) =>
      !empty(v) && str(v).length < n ? `Must be at least ${n} characters` : null,

  pattern:
    (re, msg) =>
    (v) =>
      !empty(v) && !re.test(str(v)) ? msg : null,

  email: (v) =>
    !empty(v) && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(str(v)) ? "Enter a valid email address" : null,

  /** Exactly one address to send to: no names, commas or angle brackets. */
  mailbox: (v) => (!empty(v) && !isMailbox(v) ? "Enter one email address, like name@company.com" : null),

  // Lenient North-American phone: 10 digits, optional +1, any common
  // punctuation, and an optional extension ("x203", "ext. 203").
  phone: (v) => {
    if (empty(v)) return null;
    const main = str(v).replace(PHONE_EXTENSION, "");
    const digits = main.replace(/\D/g, "");
    const ok = (digits.length === 10 || (digits.length === 11 && digits.startsWith("1"))) &&
      /^[+\d\s().-]+$/.test(main);
    return ok ? null : "Enter a 10-digit phone number only, like 602-555-0100 (an extension as x203)";
  },

  date: (v) => {
    if (empty(v)) return null;
    const s = str(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return "Enter a date as YYYY-MM-DD";
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? "That date does not exist" : null;
  },

  time12: (v) =>
    !empty(v) && !/^(1[0-2]|0?[1-9]):[0-5]\d\s?(AM|PM)$/i.test(str(v)) ? "Enter a time like 9:30 AM" : null,

  int:
    ({ min = -Infinity, max = Infinity } = {}) =>
    (v) => {
      if (empty(v)) return null;
      const s = str(v).replace(/,/g, "");
      if (!/^-?\d+$/.test(s)) return "Enter a whole number";
      const n = Number(s);
      if (n < min) return `Must be at least ${min}`;
      if (n > max) return `Must be ${max} or less`;
      return null;
    },

  num:
    ({ min = -Infinity, max = Infinity } = {}) =>
    (v) => {
      if (empty(v)) return null;
      const s = str(v).replace(/[$,]/g, "");
      if (!/^-?\d+(\.\d+)?$/.test(s)) return "Enter a number";
      const n = Number(s);
      if (n < min) return `Must be at least ${min}`;
      if (n > max) return `Must be ${max} or less`;
      return null;
    },

  /** A positive integer id from a <select>. */
  id: (v) => (!empty(v) && !/^[1-9]\d*$/.test(str(v)) ? "Choose a valid option" : null),

  oneOf:
    (list, msg = "Choose one of the listed options") =>
    (v) =>
      !empty(v) && !list.map(String).includes(str(v)) ? msg : null,

  stateCode: (v) =>
    !empty(v) && !normalizeState(str(v)) ? "Enter a US state code, e.g. AZ" : null,

  zip: (v) => (!empty(v) && !/^\d{5}(-\d{4})?$/.test(str(v)) ? "Enter a 5-digit ZIP code" : null),

  /** http(s) URL, or a site-relative path such as /logo.svg. */
  urlOrPath: (v) =>
    !empty(v) && !/^(https?:\/\/[^\s/$.?#].[^\s]*|\/[^\s]*)$/i.test(str(v))
      ? "Enter a URL starting with https:// or a path starting with /"
      : null,

  /** A website: example.com, www.example.com/page or https://example.com (no spaces, a real-looking domain). */
  website: (v) =>
    !empty(v) && !/^(https?:\/\/)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?([/?#][^\s]*)?$/i.test(str(v))
      ? "Enter a website like example.com or https://www.example.com"
      : null,

  /** Several email addresses, separated by commas or semicolons. */
  emails: (v) => {
    if (empty(v)) return null;
    const bad = str(v).split(/[,;]/).map((x) => x.trim()).filter((x) => x && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x));
    return bad.length ? `Not an email address: ${bad.slice(0, 3).join(", ")}` : null;
  },

  hostname: (v) =>
    !empty(v) && !/^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i.test(str(v))
      ? "Enter a hostname like smtp.example.com"
      : null,


  username: (v) =>
    !empty(v) && !/^[a-z0-9][a-z0-9._-]{2,24}$/i.test(str(v))
      ? "3–25 letters, numbers, dots, dashes or underscores"
      : null,

  /** Escape hatch: fn(value, allValues) => message | null */
  custom: (fn) => (v, all) => fn(v, all),
};

/**
 * Run a schema over a values object.
 * `cross(values, errors)` may add cross-field errors (e.g. end date before start).
 */
export function validate(values, schema, cross) {
  const errors = {};
  for (const [field, fieldRules] of Object.entries(schema)) {
    for (const rule of fieldRules) {
      const msg = rule(values[field], values);
      if (msg) {
        errors[field] = msg;
        break; // first failing rule per field
      }
    }
  }
  if (cross) cross(values, errors);
  return { ok: Object.keys(errors).length === 0, errors };
}

/** Pull the named fields out of a FormData into a plain object of trimmed strings. */
export function formValues(formData, fields) {
  const out = {};
  for (const f of fields) {
    const v = formData.get(f);
    // Line breaks as "\n": a browser sends a textarea's as "\r\n".
    out[f] = v == null ? "" : typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Schemas — one per form, shared by the action and the component.
// ---------------------------------------------------------------------------

export const ROLES = ["admin", "manager", "agent", "client"];
export const PAY_MODEL_KEYS = ["commission", "hybrid"];
export const ROUNDING_KEYS = ["hour_up", "day_up", "day_nearest", "none"];
export const PAY_PERIOD_KEYS = ["weekly", "biweekly", "semimonthly", "monthly", "custom"];
export const USER_STATUSES = ["active", "invited", "disabled"];
export const DURATIONS = ["15", "30", "45", "60", "90"];

/** Appointment start times offered in the forms, every half hour of the working day. */
export const APPOINTMENT_TIMES = [
  "8:00 AM", "8:30 AM", "9:00 AM", "9:30 AM", "10:00 AM", "10:30 AM", "11:00 AM", "11:30 AM",
  "12:00 PM", "12:30 PM", "1:00 PM", "1:30 PM", "2:00 PM", "2:30 PM", "3:00 PM", "3:30 PM",
  "4:00 PM", "4:30 PM", "5:00 PM", "5:30 PM",
];
/** Call-back reminder times, every quarter hour from 5:00 AM (Jen, Dec 2026: West Coast call-backs at 5 and 6) to 8:45 PM. */
export const REMINDER_TIMES = Array.from({ length: 64 }, (_, i) => {
  const minutes = 5 * 60 + i * 15;
  const h = Math.floor(minutes / 60);
  return `${((h + 11) % 12) + 1}:${String(minutes % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
});

const { required, max, email, mailbox, phone, date, time12, int, num, id, oneOf, stateCode, zip, urlOrPath, username, website } = rules;

/**
 * A path inside this app, or the fallback. Used wherever a URL parameter
 * decides where to send someone after sign-in: "/leads/12" passes,
 * "//evil.example", "/\evil", "https://…" and anything with whitespace
 * do not — a browser would leave the site for all of them.
 */
export function safeInternalPath(value, fallback = "/") {
  const v = String(value ?? "").trim();
  return /^\/(?![/\\])[^\s\u0000-\u001f]*$/.test(v) ? v : fallback;
}

export const schemas = {
  login: {
    email: [required("Email is required"), email, max(120)],
    password: [required("Password is required"), max(200)],
  },

  lead: {
    company_name: [required("Company name is required"), max(120)],
    contact_name: [max(80)],
    contact_title: [max(60)],
    phone: [phone],
    fax: [phone],
    contact_mobile: [phone],
    contact_phone: [phone],
    email: [email, max(120)],
    decision_maker: [max(80)],
    dm_title: [max(60)],
    dm_phone: [phone],
    dm_mobile: [phone],
    dm_email: [email, max(120)],
    contact2_name: [max(80)],
    contact2_title: [max(60)],
    contact2_phone: [phone],
    contact2_mobile: [phone],
    contact2_email: [email, max(120)],
    producer_name: [max(80)],
    website: [website, max(120)],
    address: [max(120)],
    city: [max(60)],
    state: [stateCode],
    zip: [zip],
    county: [max(60)],
    // 4 digits, with the 2-digit extension the SIC list carries ("7342-00"), or the 8-digit form other lists use
    // ("73420000", Sean's old system, Dec 2026).
    sic_code: [rules.pattern(/^(\d{2,8}|\d{4}-\d{2,4})$/, "SIC codes are digits, e.g. 6411, 7342-00 or 73420000")],
    description: [max(255)],
    list_source: [max(80)],
    location: [max(60)],
    employees: [int({ min: 0, max: 1000000 })],
    covered_employees: [int({ min: 0, max: 1000000 })],
    autos: [int({ min: 0, max: 100000 })],
    // The Business tab's details (Sean, Oct 2026).
    location_ownership: [oneOf(["own", "lease"])],
    building_age: [int({ min: 0, max: 500 })],
    building_stories: [int({ min: 0, max: 300 })],
    building_acres: [num({ min: 0, max: 99999 })],
    employees_full_time: [int({ min: 0, max: 1000000 })],
    employees_part_time: [int({ min: 0, max: 1000000 })],
    subcontractors_pct: [num({ min: 0, max: 100 })],
    travel_radius: [oneOf(["25", "50", "100", "250", "300", "500+"])],
    drivers: [int({ min: 0, max: 100000 })],
    // The experience MOD on work comp, as written: .85, 1.50.
    xmod: [rules.custom((v) => (!v || (/^(\d?\.\d{1,2}|\d(\.\d{0,2})?)$/.test(String(v).trim()) && Number(v) > 0) ? null : "An XMOD is a number like .85 or 1.50"))],
    professionals: [int({ min: 0, max: 1000000 })],
    sales_volume: [max(30)],
    annual_payroll: [max(30)],
    dot_number: [rules.custom((v) => (!v || /^\d{1,10}$/.test(String(v).replace(/\D/g, "")) ? null : "A DOT number is up to 10 digits"))],
    cargo: [max(100)],
    claims_3yrs: [oneOf(["yes", "no"])],
    ein: [rules.custom((v) => (!v || normalizeEin(v) ? null : "An EIN is 9 digits, like 12-3456789"))],
    years_in_business: [int({ min: 0, max: 300 })],
    estimated_annual_premium: [max(30)],
    internal_notes: [max(5000)],
    client_note: [max(CLIENT_NOTE_MAX)],
    status_id: [id],
    project_id: [id],
    agency_id: [id],
    assigned_user_id: [id],
  },

  project: {
    name: [required("Project name is required"), max(120)],
    company_id: [id],
    project_type_id: [id],
    status_id: [id],
    appt_project_id: [id],
    description: [max(500)],
    client_name: [max(120)],
    amount_paid: [num({ min: 0, max: 100000000 })],
    start_date: [date],
    end_date: [date],
    // What it is to deliver between those dates: leads (developed) and appointments.
    lead_goal: [int({ min: 0, max: 1000000 })],
    appt_goal: [int({ min: 0, max: 1000000 })],
    // …and a month (Sean, Oct 2026): the overall goal follows from it when none is given.
    lead_goal_month: [int({ min: 0, max: 100000 })],
    appt_goal_month: [int({ min: 0, max: 100000 })],
    // The Pipeline by Month's projected appointment rate, a % (Sean, Nov 2026); none is 20%.
    projected_conversion: [num({ min: 0, max: 100 })],
    // What the client is billed for a lead and an appointment (Reports' billing listing; Nov 2026).
    bill_lead_rate: [num({ min: 0, max: 100000 })],
    bill_appointment_rate: [num({ min: 0, max: 100000 })],
    // Lead delivery: addresses separated by commas (a leading "_" sends that one a link).
    email: [max(500), rules.custom((v) => {
      const { bad } = parseDeliveryAddresses(v);
      return bad.length ? `Not an email address: ${bad.slice(0, 3).join(", ")}` : null;
    })],
    delivery_link_only: [oneOf(["off", "on"])],
    delivers: [oneOf(["", "both", "leads", "appointments"])],
    appt_texts: [oneOf(["off", "on"])],
    // The project's office (an agent and office of the client's, in its own state).
    contact_name: [max(80)],
    contact_title: [max(60)],
    phone: [phone],
    address: [max(120)],
    city: [max(60)],
    state: [stateCode],
    zip: [zip],
    timezone_id: [id],
  },

  /**
   * Project Info (the client profile sheet; Sean, Oct 2026): the agent and
   * office, the producers (first, last, email, and whether they get leads by
   * email), and the questions on appointments and the agency. The states,
   * carriers and days to avoid come as several values each, checked apart.
   */
  projectInfo: {
    contact_name: [max(80)],
    address: [max(120)],
    city: [max(60)],
    state: [stateCode],
    zip: [zip],
    phone: [phone],
    agent_mobile: [phone],
    agent_email: [mailbox, max(254)],
    ...Object.fromEntries(Array.from({ length: MAX_PRODUCERS }, (_, i) => i + 1).flatMap((n) => [
      [`producer_first_${n}`, [max(40)]],
      [`producer_last_${n}`, [max(40)]],
      [`producer_email_${n}`, [mailbox, max(254)]],
      [`producer_leads_${n}`, [oneOf(["", "on"])]],
      [`producer_gets_${n}`, [oneOf(["", "both", "leads", "appointments"])]],
      [`producer_mobile_${n}`, [phone]],
      [`producer_texts_${n}`, [oneOf(["", "on"])]],
    ])),
    personal_lines: [oneOf(["yes", "no"])],
    min_employees: [int({ min: 0, max: MIN_EMPLOYEES_MAX })],
    quote_time: [oneOf(QUOTE_TIMES)],
    quote_min_time: [oneOf(QUOTE_MIN_TIMES)],
    wc_mono: [oneOf(["yes", "no"])],
    wc_min_employees: [int({ min: 0, max: 1000000 })],
    auto_mono: [oneOf(["yes", "no"])],
    auto_min_autos: [int({ min: 0, max: 1000000 })],
    health_only: [oneOf(["yes", "no"])],
    health_min_lives: [int({ min: 0, max: 1000000 })],
    special_programs: [max(4000)],
    value_added: [max(4000)],
    exclusive_program: [max(4000)],
    industry_notes: [max(4000)],
  },

  /** Sending a client the private link to their Project Info. */
  infoLink: {
    project_id: [required("Missing project"), id],
    to: [required("Who should get it?"), mailbox, max(254)],
    name: [max(120)],
  },

  /** USD paid per lead, appointment and confirmation on a project. */
  projectRates: {
    lead_rate: [num({ min: 0, max: 10000 })],
    appointment_rate: [num({ min: 0, max: 10000 })],
    confirmation_rate: [num({ min: 0, max: 10000 })],
    // A DB dev or appointment project's Special Pay: leads (or appointments) a pay period, and USD more each once hit (both blank: none).
    special_goal: [int({ min: 1, max: 1000 })],
    special_rate: [num({ min: 0, max: 1000 })],
  },

  appointment: {
    lead_id: [required("Choose a lead"), id],
    appt_date: [required("Date is required"), date],
    appt_time: [required("Time is required"), time12],
    duration_min: [oneOf(DURATIONS, "Choose a duration")],
    status_id: [id],
    user_id: [id],
    rep_name: [max(80)],
    client_note: [max(CLIENT_NOTE_MAX)],
  },

  user: {
    first_name: [max(40)],
    last_name: [max(40)],
    email: [required("Email is required"), email, max(120)],
    phone: [phone],
    // More on each person (Sean, Oct 2026): extension, mobile, state, time zone, birthday, start date.
    phone_ext: [rules.pattern(/^\d{1,8}$/, "An extension is digits only")],
    mobile: [phone],
    state: [rules.custom((v) => (!v || normalizeState(v) ? null : "Enter a US state, e.g. AZ"))],
    timezone_id: [id],
    birth_date: [date],
    start_date: [date],
    role: [required("Choose a role"), oneOf(ROLES, "Choose a valid role")],
    status: [oneOf(USER_STATUSES)],
    username: [username],
    company_id: [id],
    // A client login: all its client's projects, or only those ticked (Sean, Nov 2026: the client's producers).
    project_scope: [oneOf(["all", "only"], "Choose which projects they see")],
    // …those ticked (each a project_ids; checked against their client's when saved).
    project_ids: [],
    // …and whether it's one of the client's Agents ("1") or the client's own login kept to some (Sean, Dec 2026).
    client_agent: [],
    // How an account manager or agent is paid. The hourly range is the one in Settings, checked by the database.
    pay_model: [oneOf(PAY_MODEL_KEYS, "Choose how they are paid")],
    hourly_rate: [num({ min: 0, max: 1000 })],
    // Their own appointment and confirmation pay, and their bonus plan (Sean, Nov 2026).
    appointment_rate: [num({ min: 0, max: 1000 })],
    confirmation_rate: [num({ min: 0, max: 1000 })],
    bonus_plan: [oneOf(["", "lead", "appointment"], "Choose a bonus plan")],
    // A new account: an emailed invitation link, or a temporary password the administrator gives them.
    access: [oneOf(["later", "invite", "password"])],
    temp_password: [rules.custom((v) => (v && (String(v).length < 10 || String(v).length > 72) ? "A temporary password is 10 to 72 characters" : null))],
    send_link: [],
  },

  // A new temporary password for an existing account (Users, row menu).
  tempPassword: {
    id: [required("Missing user"), id],
    temp_password: [required("Enter a temporary password"), rules.min(10), max(72)],
    send_link: [],
  },

  // Each person's own contact details (My Security).
  profile: {
    first_name: [required("Enter your first name"), max(40)],
    last_name: [max(40)],
    phone: [phone],
    mobile: [phone],
    bio: [max(280)],
    // A birthday as month and day (the year is never asked): checked together by birthdayOf().
    birthday_month: [int({ min: 1, max: 12 })],
    birthday_day: [int({ min: 1, max: 31 })],
  },

  // A client's website (their branding).
  branding: {
    website: [website, max(200)],
  },

  // A note on a time of day on a project's calendar.
  calendarNote: {
    project_id: [required("Missing project"), id],
    on_date: [required("Choose the day"), date],
    at_time: [required("Choose the time"), time12],
    // Optional: where the note's time ends (a stretch dragged across the calendar).
    until_time: [time12],
    body: [required("Write the note"), max(300)],
  },

  bulletin: {
    message: [required("Write something to post"), rules.min(3), max(100)],
    message_type: [oneOf(["IN", "AL"])],
    project_id: [id],
  },

  // A call result recorded from the lead sheet. What each result needs (an
  // appointment date, a corrected renewal date) is checked by
  // record_call_result() in the database, which knows what the result does.
  callResult: {
    lead_id: [required("Missing lead"), id],
    result_id: [required("Choose a call result"), id],
    project_id: [id],
    notes: [max(1000)],
    client_note: [max(CLIENT_NOTE_MAX)],
    appt_date: [date],
    appt_time: [time12],
    duration_min: [oneOf(DURATIONS, "Choose a duration")],
    rep_name: [max(80)],
    corrected_xdate: [date],
    // Lead-Corrected on a lead with no developer: the lead manager who developed it, or 0 for nobody (Sean, Nov 2026).
    lead_manager: [rules.pattern(/^\d{1,18}$/, "Choose the lead manager who developed this lead")],
    // A Lead or an Appointment needs it; the action says so when it is missing.
    ultimate_xdate: [date],
  },

  // Settings › Pay & time: the ranges project and hourly rates are picked from, and how time is counted.
  payRules: {
    lead_min: [required("Required"), num({ min: 0, max: 10000 })],
    lead_max: [required("Required"), num({ min: 0, max: 10000 })],
    lead_step: [required("Required"), num({ min: 0.01, max: 1000 })],
    appointment_min: [required("Required"), num({ min: 0, max: 10000 })],
    appointment_max: [required("Required"), num({ min: 0, max: 10000 })],
    appointment_step: [required("Required"), num({ min: 0.01, max: 1000 })],
    special_min: [required("Required"), num({ min: 0, max: 10000 })],
    special_max: [required("Required"), num({ min: 0, max: 10000 })],
    special_step: [required("Required"), num({ min: 0.01, max: 1000 })],
    hourly_min: [required("Required"), num({ min: 0, max: 1000 })],
    hourly_max: [required("Required"), num({ min: 0, max: 1000 })],
    idle_minutes: [required("Required"), int({ min: 1, max: 60 })],
    call_minutes: [required("Required"), int({ min: 0, max: 240 })],
    rounding: [required("Choose how time rounds"), oneOf(ROUNDING_KEYS)],
    round_to: [required("Required"), oneOf(["1", "5", "6", "10", "15", "30", "60"], "Choose 1, 5, 6, 10, 15, 30 or 60 minutes")],
    pay_period: [required("Choose the pay period"), oneOf(PAY_PERIOD_KEYS)],
    period_start: [required("Choose the day a pay period starts"), date],
  },

  csvImport: {
    project_id: [required("Choose the project these names go into"), id],
    list_source: [max(80)],
  },

  // The mail server itself is set in the server's environment, not here.
  settings: {
    org_name: [required("Company name is required"), max(80)],
    org_email: [email, max(120)],
    org_phone: [phone],
    product_name: [max(40)],
    logo: [urlOrPath, max(200)],
    mail_from: [mailbox, max(120)],
  },

  // A name's coverage, from the Coverage tab: the Ultimate X-Date, the
  // prospect's agency, and each policy line's X-date and carrier.
  coverage: {
    lead_id: [required("Missing lead"), id],
    ultimate_xdate: [date],
    agency_name: [max(120)],
    agency_years: [int({ min: 0, max: 150 })],
    ...Object.fromEntries(POLICY_LINES.flatMap((l) => [[l.date, [date]], [l.carrier, [max(120)]]])),
  },

  // An insurance carrier (Insurance Cos.): its name, the lines it writes and
  // the states it is active in ("AZ, CA, NM"; checked in the action too).
  carrier: {
    id: [id],
    name: [required("Name the carrier"), max(120)],
    association: [max(120)],
    territory: [max(300), rules.custom((v) => {
      const bad = String(v ?? "").split(/[,;]+/).map((x) => x.trim()).filter((x) => x && !normalizeState(x));
      return bad.length ? `Not a US state: ${bad.slice(0, 3).join(", ")}` : null;
    })],
  },

  // The leads and appointments a manager means to develop today.
  dailyGoals: {
    leads_goal: [int({ min: 0, max: 1000 })],
    appts_goal: [int({ min: 0, max: 1000 })],
  },

  // Time blocked out on a project's calendar: days, and a time of day unless all day.
  calendarBlock: {
    project_id: [required("Missing project"), id],
    starts_on: [required("Choose the day"), date],
    ends_on: [date],
    start_time: [time12],
    end_time: [time12],
    note: [max(200)],
  },

  // A month's production goals (the administrator's chart).
  productionGoal: {
    month: [required("Choose the month"), date],
    leads_goal: [int({ min: 0, max: 1000000 })],
    appts_goal: [int({ min: 0, max: 1000000 })],
    leads_per_hour: [num({ min: 0, max: 100 })],
    appts_per_hour: [num({ min: 0, max: 100 })],
  },

  // An appointment or call-back reminder moved on the dashboard's calendar.
  scheduleMove: {
    kind: [oneOf(["appointment", "reminder"], "Only appointments and reminders move")],
    id: [required("Missing item"), id],
    date: [required("Choose the day"), date],
    time: [required("Choose the time"), time12],
  },

  // One pay period on the schedule (Settings): its days, pay date, and the days closed or optional.
  payPeriod: {
    id: [id],
    starts_on: [required("Choose the first day"), date],
    ends_on: [required("Choose the last day"), date],
    pay_date: [date],
    closed_dates: [max(300)],
    closed_label: [max(80)],
    optional_dates: [max(300)],
    optional_label: [max(80)],
  },

  // One of a lead's notes, edited on its Notes tab.
  leadNote: {
    lead_id: [required("Missing lead"), id],
    kind: [oneOf(["client", "internal"], "Which notes?")],
    text: [rules.custom((v) => (String(v ?? "").length > CLIENT_NOTE_MAX ? "Keep notes under 10,000 characters" : null))],
  },

  // A call-back reminder on a lead sheet.
  // A lead handed to someone else to call, with a note and a time to call (send_lead()).
  sendLead: {
    lead_id: [required("Missing lead"), id],
    to: [required("Choose who to send it to"), id],
    remind_date: [date],
    remind_time: [time12],
    note: [max(1000)],
  },

  reminder: {
    lead_id: [required("Missing lead"), id],
    remind_date: [required("Choose the day"), date],
    remind_time: [required("Choose the time"), time12],
    note: [max(300)],
  },

  // A text to a lead's contact (Nov 2026): `to`, one of the lead's numbers (checked against them in sendLeadText()).
  leadText: {
    lead_id: [required("Missing lead"), id],
    to: [required("Choose the number to text"), phone],
    body: [required("Write the text first"), max(TEXT_LIMIT)],
  },

  // An email to a name's contact, from its lead sheet.
  leadEmail: {
    lead_id: [required("Missing lead"), id],
    to: [required("Enter the address to send it to"), mailbox, max(254)],
    subject: [required("Give the email a subject"), max(EMAIL_LIMITS.subject)],
    body: [required("Write the email first"), max(EMAIL_LIMITS.body)],
    // An email template picked (Nov 2026); its files (`attach`, several) are checked against the template's own when sending.
    template_id: [id],
  },

  // Set or change your own password. Matching is a cross-field rule below.
  password: {
    password: [required("Enter a new password"), rules.min(10), max(72)],
    confirm: [required("Type the new password again")],
  },

  // Direct messages. Recipients (roles, people) are multi-value and checked in the action.
  notification: {
    title: [required("Give the notification a title"), max(120)],
    body: [max(1000)],
    // Inside the app only, e.g. /leads/123 — never a link that leaves Lighthouse.
    link: [rules.pattern(/^\/(?![/\\])\S*$/, "Use a page inside Lighthouse, starting with /"), max(300)],
  },

  // A reply in a notification's conversation. The notification id is checked in the action.
  reply: {
    body: [required("Write a reply first"), max(1000)],
  },

  company: {
    name: [required("Company name is required"), max(120)],
    contact_name: [max(80)],
    contact_title: [max(60)],
    email: [email, max(120)],
    phone: [phone],
    // Its mobile (Sean, Dec 2026), for a text to every client.
    mobile: [phone],
    address: [max(120)],
    city: [max(60)],
    state: [stateCode],
    zip: [zip],
    website: [website, max(120)],
    status: [oneOf(["active", "paused", "completed"])],
    agency_group_id: [id],
    timezone_id: [id],
    subscription_start: [date],
    subscription_end: [date],
    // Its Sales Rep: an administrator or manager.
    sales_rep_id: [id],
  },
};

// Cross-field rules that a single-field schema cannot express.
const daysBetweenIso = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

export const cross = {
  password(values, errors) {
    if (!errors.password && !errors.confirm && values.password !== values.confirm) {
      errors.confirm = "The two passwords don't match";
    }
  },
  project(values, errors) {
    if (!errors.start_date && !errors.end_date && values.start_date && values.end_date &&
        values.end_date < values.start_date) {
      errors.end_date = "The due date must be on or after the start date";
    }
  },
  /** A producer ticked to get leads by email needs an address to send them to. */
  projectInfo(values, errors) {
    for (let n = 1; n <= MAX_PRODUCERS; n++) {
      if (values[`producer_leads_${n}`] === "on" && !str(values[`producer_email_${n}`]) && !errors[`producer_email_${n}`]) {
        errors[`producer_email_${n}`] = "Add their email to send them leads";
      }
      // Texts (Sean, Nov 2026): a mobile number to send them to.
      if (values[`producer_texts_${n}`] === "on" && !str(values[`producer_mobile_${n}`]) && !errors[`producer_mobile_${n}`]) {
        errors[`producer_mobile_${n}`] = "Add their mobile to text them";
      }
    }
  },
  company(values, errors) {
    if (!errors.subscription_start && !errors.subscription_end && values.subscription_start && values.subscription_end &&
        values.subscription_end < values.subscription_start) {
      errors.subscription_end = "End date must be on or after the start date";
    }
  },
  user(values, errors) {
    // Client-portal users are scoped to a company by RLS; without one they see nothing.
    if (!errors.company_id && values.role === "client" && !values.company_id) {
      errors.company_id = "Choose the client this person belongs to (add the client on the Clients page first)";
    }
    if (values.role === "client" && values.project_scope === "only" && !values.project_ids) {
      errors.project_ids = "Tick the projects they should see";
    }
    // Hybrid pay compares the hourly pay with the commission, so it needs a rate.
    if (!errors.hourly_rate && values.pay_model === "hybrid" && str(values.hourly_rate) === "") {
      errors.hourly_rate = "Hybrid pay needs an hourly rate";
    }
  },
  payPeriod(values, errors) {
    if (errors.starts_on || errors.ends_on) return;
    const { starts_on: from, ends_on: to } = values;
    if (to < from) {
      errors.ends_on = "The last day is before the first";
      return;
    }
    if (daysBetweenIso(from, to) > 62) errors.ends_on = "A pay period is two months at most";
    for (const key of ["closed_dates", "optional_dates"]) {
      const { bad } = parsePeriodDays(values[key], from, to);
      if (bad.length && !errors[key]) errors[key] = `Not a day in this period: ${bad.slice(0, 3).join(", ")}`;
    }
  },
  payRules(values, errors) {
    const amount = (k) => Number(str(values[k]).replace(/[$,]/g, ""));
    for (const kind of ["lead", "appointment", "special", "hourly"]) {
      if (!errors[`${kind}_min`] && !errors[`${kind}_max`] && amount(`${kind}_max`) < amount(`${kind}_min`)) {
        errors[`${kind}_max`] = "Must be at least the lowest rate";
      }
    }
  },
  projectRates(values, errors) {
    // Special Pay takes both a goal and an amount, or neither.
    const goal = str(values.special_goal);
    const rate = Number(str(values.special_rate).replace(/[$,]/g, "")) || 0;
    if (!errors.special_goal && !errors.special_rate) {
      if (goal && !rate) errors.special_rate = "Set what the Special Pay is each, or clear the goal";
      else if (!goal && rate) errors.special_goal = "Set the goal, or clear the Special Pay";
    }
  },
  appointment(values, errors) {
    if (!errors.appt_date && values.appt_date) {
      const d = new Date(`${values.appt_date}T00:00:00Z`);
      const floor = new Date(); floor.setUTCFullYear(floor.getUTCFullYear() - 1);
      const ceil = new Date(); ceil.setUTCFullYear(ceil.getUTCFullYear() + 2);
      if (d < floor) errors.appt_date = "That date is more than a year in the past";
      else if (d > ceil) errors.appt_date = "That date is more than two years out";
    }
  },
};

