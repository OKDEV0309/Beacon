import {
  LayoutDashboard, Target, CalendarDays, CalendarRange, Users, FolderKanban,
  UserCog, Building2, Combine, MessageSquareText, ClipboardCheck, Megaphone, FileText,
  Upload, BarChart3, BellRing, ShieldCheck, Settings, History, KeyRound, Database, Bell, PhoneCall, PhoneForwarded,
  CalendarSearch, Banknote, Clock, ClipboardList, UsersRound, Palette, Timer, Goal, ClipboardPen, Gauge, ListFilter, Wallet, Receipt, Crown, Flame, PiggyBank, UserPlus, GraduationCap } from "lucide-react";

export const ROLES = {
  admin: { label: "Administrator" },
  manager: { label: "Account Manager" },
  agent: { label: "Agent" },
  client: { label: "Client" },
};

const ALL = ["admin", "manager", "agent", "client"];

const STAFF = ["admin", "manager", "agent"];

// Pages open to more roles than the section they sit in. A lead sheet is
// where every call is worked, so anyone with a call list can open one; the
// full Leads list stays with administrators and agents.
// A lead sheet: staff, and a client for the names on their own projects (Row Level Security keeps the rest from them; Sean, Oct 2026).
const DETAIL_ROLES = [
  [/^\/leads\/\d+$/, [...STAFF, "client"]],
  // X-Dates by Month, opened from a client's own project (its month bars; Sean, Oct 2026): their projects only.
  [/^\/reports\/x-dates$/, ["admin", "client"]],
];

/**
 * Which roles may open a path. Detail pages inherit from their section, so
 * /projects/12 follows /projects, unless DETAIL_ROLES says otherwise. Paths
 * not listed here (the dashboard, the login screen) are open to anyone
 * signed in.
 */
export function rolesForPath(pathname) {
  const detail = DETAIL_ROLES.find(([re]) => re.test(pathname));
  if (detail) return detail[1];
  const item = navGroups
    .flatMap((g) => g.items)
    .filter((i) => i.href !== "/")
    .sort((a, b) => b.href.length - a.href.length)
    .find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  return item?.roles ?? null;
}

/**
 * Whether `user` (with `role`) sees a menu item: its roles, and for one kept to Sales Reps (`salesReps`),
 * an account manager only when they are a client's Sales Rep (Sean, Nov 2026: Payments Due).
 */
export const showsItem = (item, role, user = null) =>
  item.roles.includes(role) && !(item.salesReps && role === "manager" && !user?.salesRep)
  // A client's Invoices (Sean, Dec 2026): only when an administrator has turned them on for the client.
  && !(item.clientInvoices && role === "client" && !user?.clientInvoices);

/** Whether `user` may open `pathname`: as rolesForPath() says, and its section's Sales Rep rule. Null when unlisted. */
export function mayOpen(pathname, role, user = null) {
  const roles = rolesForPath(pathname);
  if (!roles) return null;
  const item = navGroups.flatMap((g) => g.items).find((i) => (i.salesReps || i.clientInvoices) && (pathname === i.href || pathname.startsWith(`${i.href}/`)));
  return roles.includes(role) && !(item?.salesReps && role === "manager" && !user?.salesRep)
    && !(item?.clientInvoices && role === "client" && !user?.clientInvoices);
}

const groupsAsWritten = [
  {
    label: "Workspace",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, roles: ALL },
      // The account manager's day: their projects, then each one's call list.
      { href: "/work", label: "My Projects", icon: PhoneCall, roles: STAFF },
      { href: "/leads", label: "Leads", icon: Target, roles: ["admin", "agent"] },
      { href: "/appointments", label: "Appointments", icon: CalendarDays, roles: ALL },
      { href: "/calendar", label: "Calendar", icon: CalendarRange, roles: ALL },
      // A referral added to any project, picked first (Sean, Dec 2026); the call list has it for its own project too.
      { href: "/add-referral", label: "Add a Referral", icon: UserPlus, roles: ["admin", "manager"] },
      // A client's own profile sheet for each project, to keep up to date (staff read it on the lead sheet).
      { href: "/project-info", label: "Project Info", icon: ClipboardList, roles: ["client"] },
    ],
  },
  {
    label: "Accounts",
    items: [
      // Administrators only (Sean, Oct 2026): a manager works their call lists from My Projects.
      { href: "/clients", label: "Clients", icon: Users, roles: ["admin"] },
      // A client's people see their own projects (Sean, Oct 2026), without what is ours to see or change.
      { href: "/projects", label: "Projects", icon: FolderKanban, roles: ["admin", "client"] },
      { href: "/account-managers", label: "Account Managers", icon: UserCog, roles: ["admin"] },
      // Program Funding's payments (client, Nov 2026): an administrator's every client's, a Sales Rep's their own.
      // Not an account manager who is no client's Sales Rep (Sean, Nov 2026): Accounts is gone from their menu.
      { href: "/payments", label: "Payments Due", icon: Wallet, roles: ["admin", "manager"], salesReps: true },
      // Billing (Sean, Dec 2026): what each project produced in the days billed (leads developed, appointments held), by
      // name, and what a prior invoice has billed already. The same people as Payments Due.
      { href: "/billing", label: "Billing", icon: Receipt, roles: ["admin", "manager"], salesReps: true },
      // A client's invoices (Sean, Dec 2026): those sent to them, when their switch (on their client page) is on.
      { href: "/invoices", label: "Invoices", icon: Receipt, roles: ["client"], clientInvoices: true },
    ],
  },
  {
    label: "Data & Insights",
    // Above Engagement (Sean, Nov 2026): what is looked at most, nearer the top.
    items: [
      // Query the whole book at once: industry, ZIPs, renewal month, client…
      { href: "/explore", label: "Lead Explorer", icon: Database, roles: ["admin", "manager"] },
      // Renewal months across the book, a client or a project; each number opens its names.
      // A client's people too (Sean, Nov 2026): their own appointment projects, by project and renewal month.
      { href: "/reports/x-dates", label: "X-Dates by Month", icon: CalendarSearch, roles: ["admin", "client"] },
      // Appointments waiting on QA (Sean, Nov 2026: with the data, under X-Dates by Month).
      { href: "/qa", label: "Quality QA", icon: ClipboardCheck, roles: ["admin", "agent"] },
      // The businesses a client (or prospect) wants to target: industries, size, territory (Sean, Oct 2026).
      // Administrators and clients only (client, Nov 2026: not account managers).
      { href: "/list-builder", label: "List Builder", icon: ListFilter, roles: ["admin", "client"] },
      { href: "/imports", label: "Imports", icon: Upload, roles: ["admin"] },
      // A project list's names we already have elsewhere with a renewal date, to bring in (Sean, Nov 2026).
      { href: "/reports/matches", label: "Match Tool", icon: Combine, roles: ["admin"] },
      // Agents get the same page scoped to their own productivity.
      { href: "/reports", label: "Reports", icon: BarChart3, roles: ["admin", "agent", "client"] },
      // The carriers, with the states, leads and clients our leads give them (Sean, Nov 2026: here, under Reports).
      { href: "/insurance-companies", label: "Insurance Cos.", icon: Building2, roles: ["admin"] },
      // Calls and paid events per day; everyone but an administrator sees only their own.
      { href: "/reports/production", label: "Production & Pay", icon: Banknote, roles: ["admin", "manager", "agent"] },
      // Time worked in the app, hourly vs commission per pay period; everyone but an administrator sees their own.
      { href: "/reports/pay", label: "Pay & Hours", icon: Clock, roles: ["admin", "manager", "agent"] },
      // When calls turn into leads and appointments, by day and hour in the business's local time (Sean and Darcy, Nov
      // 2026): the Production Heat Map; a manager's, the projects they're assigned to.
      { href: "/reports/heat-map", label: "Production Heat Map", icon: Flame, roles: ["admin", "manager"] },
      // Every call on the Lighthouse phone, listed, and a number looked up (Sean, Nov 2026); a manager their own.
      { href: "/reports/calls", label: "Call Log", icon: PhoneForwarded, roles: ["admin", "manager"] },
      // One person's day by the hour: calls, leads and appointments; agents see their own.
      { href: "/reports/hourly", label: "Hourly Progress", icon: Timer, roles: ["admin", "manager", "agent"] },
      // A manager's Pipeline Report (Sean, Oct 2026): their projects' renewals by manager, as on X-Dates by Month.
      { href: "/reports/pipeline", label: "Pipeline Report", icon: Gauge, roles: ["manager"] },
      // Each project against its lead and appointment goals: owed, ahead, days to go.
      { href: "/reports/goals", label: "Project Goals", icon: Goal, roles: ["admin", "manager"] },
      // Every update clients make to their appointments, as they come in.
      // What Signature Select subscriptions bring in, by client and time (Sean, Nov 2026).
      { href: "/reports/select", label: "Signature Select", icon: Crown, roles: ["admin"] },
      // What each client's programs are worth, what came in and is owed, what delivering them cost in pay, and the
      // profit, by client, project and manager (Sean, Dec 2026).
      { href: "/reports/profit", label: "Contracts & Profit", icon: PiggyBank, roles: ["admin"] },
      { href: "/reports/appointment-updates", label: "Appointment Updates", icon: ClipboardPen, roles: ["admin"] },
      { href: "/alerts", label: "Alert Engine", icon: BellRing, roles: ["admin"] },
    ],
  },
  {
    label: "Engagement",
    items: [
      { href: "/notifications", label: "Notifications", icon: Bell, roles: ALL },
      { href: "/feedback", label: "Client Feedback", icon: MessageSquareText, roles: ["admin", "client"] },
      { href: "/bulletin", label: "Bulletin Board", icon: Megaphone, roles: ["admin", "manager", "agent"] },
      { href: "/documents", label: "Documents", icon: FileText, roles: ALL },
      // How-to videos by category, each for the roles it's made for (Sean, Dec 2026).
      { href: "/training", label: "Training", icon: GraduationCap, roles: ALL },
      // The staff with their photos, as the old Meet DCM (a client's own people first).
      { href: "/team", label: "Meet the Team", icon: UsersRound, roles: ALL },
      // A client's logo and website, shown in their workspace.
      { href: "/branding", label: "Branding", icon: Palette, roles: ["client"] },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/users", label: "Users & Access", icon: ShieldCheck, roles: ["admin"] },
      { href: "/activity", label: "Activity Log", icon: History, roles: ["admin"] },
      { href: "/security", label: "My Security", icon: KeyRound, roles: ALL },
      { href: "/settings", label: "Settings", icon: Settings, roles: ["admin"] },
    ],
  },
];

// Each section lists its screens A–Z (Sean's ask, 12/29) so a long section like
// Data & Insights is easy to scan. Dashboard stays first: it's the home screen.
const PINNED = new Set(["/"]);
const byLabel = (a, b) => (PINNED.has(b.href) - PINNED.has(a.href)) || a.label.localeCompare(b.label, "en", { sensitivity: "base" });
export const navGroups = groupsAsWritten.map((g) => ({ ...g, items: [...g.items].sort(byLabel) }));
