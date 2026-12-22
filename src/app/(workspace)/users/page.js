import { UserPlus, ShieldCheck, Users, KeyRound, Mail, ArrowRightLeft, LogIn } from "lucide-react";
import Topbar from "@/components/layout/topbar";
import EditName from "@/components/shared/edit-name";
import ToneBadge from "@/components/shared/tone-badge";
import RowActions from "@/components/shared/row-actions";
import UserForm from "@/features/users/components/user-form";
import TempPasswordForm from "@/features/users/components/temp-password-form";
import HandOverForm from "@/features/users/components/hand-over-form";
import SignInAsForm from "@/features/users/components/sign-in-as-form";
import { getCurrentUser } from "@/lib/server/session";
import StatTile from "@/components/shared/stat-tile";
import SectionHeader from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TableCell, TableRow } from "@/components/ui/table";
import FilterTable from "@/components/shared/filter-table";
import { listUsers, getAssignableStaff, getUserStats, USER_ROLE_OPTIONS, USER_STATUS_OPTIONS } from "@/features/users/queries";
import { getLookups } from "@/lib/server/lookups";
import { getTimeZones } from "@/features/clients/queries";
import { getPayProfiles, getPayRules } from "@/features/pay/queries";
import { usd } from "@/lib/pay";
import { readListParams, pageInfo } from "@/lib/paging";
import { deleteUser, resetUserTwoFactor, resendInvitation } from "@/features/users/actions";

export const dynamic = "force-dynamic";

/** Not signed up yet: invited but never set a password, or listed without a sign-in at all. */
const awaitingInvite = (u) => u.status === "invited" || (!u.auth_id && u.status !== "disabled");

const roleTone = { admin: "amber", manager: "cyan", agent: "emerald", client: "violet" };
const statusTone = { Active: "emerald", Invited: "amber", Disabled: "slate" };

export default async function UsersPage({ searchParams }) {
  const params = readListParams(await searchParams, ["role", "status", "mfa"]);
  // Starts on the managers (Sean, Dec 2026: "so clients don't get mixed in with 'all' to start with"); All says so
  // in the address (?role=all), so choosing it shows everyone rather than coming back here. A link that searches for
  // someone (a notification's, another page's) looks among everyone.
  if (!params.filters.role && !params.q) params.filters.role = "manager";
  else if (params.filters.role === "all") delete params.filters.role;
  const [{ rows, total }, users, lookups, payProfiles, payRules, me, timezones, staff] = await Promise.all([
    listUsers(params), getUserStats(), getLookups(), getPayProfiles(), getPayRules(), getCurrentUser(), getTimeZones(), getAssignableStaff(),
  ]);
  // The time zones a person can be in, as clients have them.
  const options = { ...lookups, timezones };
  const hourly = payRules.rates.hourly;

  // Tiles describe every account; the table shows one page of them.
  const active = users.filter((u) => u.status === "active").length;
  const invited = users.filter((u) => u.status === "invited").length;
  const secured = users.filter((u) => u.mfa).length;
  // Each tile's bars: its figure in each role, a client's agents as Agents (Sean, Dec 2026: a bar per account
  // read "Active 0"; the Accounts note named only admins and managers, so 49 didn't add up).
  const KINDS = [["admin", "Admin", "Admins"], ["manager", "Mgr", "Managers"], ["agent", "Agent", "Agents"], ["client", "Client", "Clients"]];
  const byKind = (keep = () => true) => KINDS.map(([k]) => users.filter((u) => u.kind === k && keep(u)).length);
  const count = byKind();
  const roleBars = (keep) => ({ series: byKind(keep), seriesLabels: KINDS.map((k) => k[1]), seriesNames: KINDS.map((k) => k[2]) });
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  const tiles = [
    { label: "Accounts", value: String(users.length),
      note: [plural(count[0], "admin", "admins"), plural(count[1], "manager", "managers"), plural(count[2], "agent", "agents"), plural(count[3], "client", "clients")].join(" · "),
      icon: Users, accent: "var(--neon-cyan)", ...roleBars() },
    { label: "Active", value: String(active), note: "can sign in",
      icon: ShieldCheck, accent: "var(--neon-emerald)", ...roleBars((u) => u.status === "active") },
    { label: "Pending Invites", value: String(invited), note: "awaiting first sign-in",
      icon: Mail, accent: "var(--neon-amber)", ...roleBars((u) => u.status === "invited") },
    { label: "Two-Factor On", value: String(secured), note: `${users.length - secured} still password-only`,
      icon: KeyRound, accent: "var(--neon-violet)", ...roleBars((u) => u.mfa) },
  ];

  return (
    <>
      <Topbar title="Users & Access" sub={`${active} active accounts · roles and two-factor`} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <div className="expand-row grid grid-cols-1 gap-4 sm:grid-cols-2 xl:flex" data-from="xl">
          {tiles.map((t, i) => (
            <StatTile key={t.label} {...t} className="animate-pop-in" style={{ animationDelay: `${i * 60}ms` }} />
          ))}
        </div>

        <Card>
          <SectionHeader
            label="Users"
            icon={Users}
            action={<UserForm options={options} hourly={hourly} trigger={<Button size="sm"><UserPlus /> Add user</Button>} />}
          />
          <FilterTable
            columns={["User", "Role", "Two-Factor", "Last login", "Status", { label: "Action", className: "text-right" }]}
            filters={[
              { key: "role", label: "Role", options: USER_ROLE_OPTIONS },
              { key: "status", label: "Status", options: USER_STATUS_OPTIONS },
              { key: "mfa", label: "Two-Factor", options: [{ value: "true", label: "On" }, { value: "false", label: "Off" }] },
            ]}
            placeholder="Search users…"
            empty="No users yet."
            query={params.q}
            selected={params.filters}
            allValues={{ role: "all" }}
            paging={pageInfo(total, params.page, params.perPage)}
            rows={rows.map((u) => ({
              id: u.id,
              node: (
                <TableRow>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <span className="flex size-8 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: u.color }}>{u.initials}</span>
                      <div>
                        <EditName name={u.name} data-user-link
                          edit={<UserForm user={{ ...u.raw, company: u.company }} options={options} pay={payProfiles.get(u.id)} hourly={hourly} />} />
                        <div className="text-xs text-muted-foreground">{u.email}</div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    {/* A client's agent (Nov 2026) reads Agent (roleOf); kept to some projects either way. */}
                    <ToneBadge tone={roleTone[u.roleTone] ?? "slate"}>{u.role}</ToneBadge>
                    {/* A client login kept to some of its client's projects (Nov 2026). */}
                    {u.raw.role === "client" && u.raw.project_scope === "only" ? (
                      <div className="mt-1 text-xs text-muted-foreground" data-project-scope={u.id}>
                        Only {(u.raw.picks ?? []).length} project{(u.raw.picks ?? []).length === 1 ? "" : "s"}
                      </div>
                    ) : null}
                    {payProfiles.get(u.id)?.model === "hybrid" ? (
                      <div className="mt-1 text-xs text-muted-foreground" data-pay={u.id}>Hybrid · {usd(payProfiles.get(u.id).rate)}/hr</div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <ToneBadge tone={u.mfa ? "emerald" : "slate"}>{u.mfa ? "On" : "Off"}</ToneBadge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.last}</TableCell>
                  {/* Set up, emailed nothing yet (Nov 2026): no sign-in until Send invitation. */}
                  <TableCell>{u.raw.status === "invited" && !u.raw.auth_id
                    ? <ToneBadge tone="slate">Not sent yet</ToneBadge>
                    : <ToneBadge tone={statusTone[u.status] ?? "slate"}>{u.status}</ToneBadge>}</TableCell>
                  <TableCell className="text-right">
                    <RowActions
                      name={u.name}
                      id={u.id}
                      edit={<UserForm user={{ ...u.raw, company: u.company }} options={options} pay={payProfiles.get(u.id)} hourly={hourly} />}
                      onResetTwoFactor={u.mfa ? resetUserTwoFactor : undefined}
                      onResendInvite={awaitingInvite(u.raw) ? resendInvitation : undefined}
                      inviteSent={Boolean(u.raw.auth_id)}
                      forms={[
                        // An administrator sees their account as they do (Sean, Dec 2026, from Mike): not another administrator's,
                        // and only one that is active with a sign-in; not while already viewing as someone.
                        ...(me?.role === "admin" && !me?.viewingAs && u.raw.role !== "admin" && u.raw.status === "active" && u.raw.auth_id
                          ? [{ key: "signinas", label: "Sign in as", icon: <LogIn />, element: <SignInAsForm user={{ id: u.id, name: u.name }} /> }] : []),
                        ...(u.id === me?.id || u.raw.status === "disabled" ? [] : [{ key: "temp", label: "Set temporary password", icon: <KeyRound />, element: <TempPasswordForm user={{ id: u.id, name: u.name }} /> }]),
                        // A member of staff's work to another, when they leave (Sean, Oct 2026): disabled already, or about to be.
                        ...(u.id === me?.id || u.raw.role === "client" ? [] : [{ key: "handover", label: "Hand over work", icon: <ArrowRightLeft />, element: <HandOverForm user={{ id: u.id, name: u.name }} staff={staff} /> }]),
                      ]}
                      onDelete={deleteUser}
                      warning="Their sign-in is removed, so they can no longer get in, and they come off every list. The work they did stays as it is. Nothing else is erased: an administrator can restore the account under Settings › Deleted records, then invite them again. To keep them on the list, set them to Disabled instead."
                    />
                  </TableCell>
                </TableRow>
              ),
            }))}
          />
        </Card>
      </div>
    </>
  );
}
