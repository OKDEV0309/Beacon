"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { useLinkStatus } from "next/link";
import Link from "@/components/shared/intent-link";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/shared/confirm-dialog";
import SignatureLogo, { SignatureSphere } from "@/components/brand/signature-logo";
import { navGroups, ROLES, showsItem } from "@/lib/nav";
import { useRole } from "@/components/layout/role-provider";
import { forgetPushThenSubmit } from "@/features/notifications/desktop";
import { useSidebar } from "@/components/layout/sidebar-provider";
import { cn } from "@/lib/utils";
import { imageUrl } from "@/lib/images";

/**
 * A thin sweep along the bottom of a sidebar item while the page it opens is
 * on its way, so a click on a slow page shows it registered. Always rendered,
 * so nothing shifts; it only fades in. Must sit inside the Link.
 */
function LoadingHint() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={cn("nav-loading", pending && "is-pending")} />;
}

/**
 * The sign-out door with its arrow drawn separately (Lucide's LogOut, split),
 * so on hover the arrow can stream out of the door: two copies half a beat
 * apart, each sliding right and fading (globals.css, .signout-button).
 */
function SignOutIcon() {
  const arrow = (
    <>
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>
  );
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 overflow-visible" aria-hidden>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <g className="signout-arrow">{arrow}</g>
      <g className="signout-arrow signout-arrow-trail">{arrow}</g>
    </svg>
  );
}

/**
 * The collapse control's panel (Lucide's PanelLeftClose, in parts): on hover
 * the sidebar's edge folds in and the chevron streams left into it, two copies
 * half a beat apart, clipped at the edge (globals.css, .collapse-button).
 */
function CollapseIcon() {
  const clip = useId();
  const chevron = <path d="m16 15-3-3 3-3" />;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden>
      <defs>
        <clipPath id={clip}><rect x="7.5" y="3" width="14" height="18" /></clipPath>
      </defs>
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" className="collapse-edge" />
      <g clipPath={`url(#${clip})`}>
        <g className="collapse-chevron">{chevron}</g>
        <g className="collapse-chevron collapse-chevron-trail">{chevron}</g>
      </g>
    </svg>
  );
}

export default function SidebarNav({ onNavigate, forceExpanded = false }) {
  const path = usePathname();
  const { role, user } = useRole();
  const { collapsed: rawCollapsed, toggle } = useSidebar();
  const [leaving, setLeaving] = useState(false); // asked whether to sign out
  const collapsed = forceExpanded ? false : rawCollapsed;
  const name = user
    ? [user.first_name, user.last_name].filter(Boolean).join(" ") || user.email
    : "Signed out";
  const initials = user
    ? `${user.first_name?.[0] ?? ""}${user.last_name?.[0] ?? ""}`.toUpperCase() || "?"
    : "?";

  // The collapsed rail's names (Nov 2026): the one pointed at or focused, in a tip to its right,
  // drawn over the page (the panel's rounded edge would cut it off), in place of the browser's slow title.
  const [tip, setTip] = useState(null); // { label, top, left }
  const showTip = (label) => (e) => {
    if (!collapsed) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2, left: r.right + 10 });
  };
  const hideTip = () => setTip(null);
  useEffect(() => {
    if (!tip) return undefined;
    window.addEventListener("scroll", hideTip, true);
    return () => window.removeEventListener("scroll", hideTip, true);
  }, [tip]);
  useEffect(() => { if (!collapsed) setTip(null); }, [collapsed]);
  const tipProps = (label) => (collapsed ? { onMouseEnter: showTip(label), onMouseLeave: hideTip, onFocus: showTip(label), onBlur: hideTip } : {});

  const groups = navGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => showsItem(i, role, user)) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="flex h-full flex-col">
      {tip && typeof document !== "undefined"
        ? createPortal(
            <div role="tooltip" data-rail-tip className="pointer-events-none fixed z-[70] -translate-y-1/2" style={{ top: tip.top, left: tip.left }}>
              <div className="animate-popover-in whitespace-nowrap rounded-md border bg-popover px-2.5 py-1.5 text-xs font-medium text-popover-foreground shadow-lg">
                {tip.label}
              </div>
            </div>,
            document.body
          )
        : null}
      {/* brand + collapse control */}
      {collapsed ? (
        <div className="flex flex-col items-center px-2 py-5">
          {/* The logo itself is the expand control when the rail is collapsed: the
              sphere of the logo above, in its blues (Dec 2026: it was the old
              blue-and-purple mark), with the same soft shadow. */}
          <button
            type="button"
            onClick={toggle}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="group rounded-xl outline-none transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-primary/60 active:scale-95"
          >
            <SignatureSphere className="size-9 drop-shadow-[0.8px_1.2px_1px_rgb(0_0_0/0.35)] transition-[filter] duration-150 group-hover:drop-shadow-[0_0_10px_var(--primary)]" />
          </button>
        </div>
      ) : (
        <div className="px-4 py-5">
          <div className="flex items-center justify-between gap-2">
            <SignatureLogo className="h-15 min-w-0 text-sidebar-foreground" />
            {!forceExpanded && (
              <button
                onClick={toggle}
                aria-label="Collapse sidebar"
                title="Collapse sidebar"
                className="collapse-button flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/55 outline-none transition-[color,background-color,transform] hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-primary/60 active:scale-90"
              >
                <CollapseIcon />
              </button>
            )}
          </div>
          <div className="mt-2 text-[0.6rem] font-bold uppercase leading-[1.5] tracking-[0.2em] text-primary">
            Lighthouse Platform
          </div>
          {/* A client's own logo (Branding), under ours. */}
          {role === "client" && user?.company?.logo_path ? (
            <div className="mt-3 flex h-12 items-center rounded-lg bg-white/90 px-2.5 py-1.5 dark:bg-white/85" data-client-logo>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={imageUrl(user.company.logo_path)} alt={`${user.company.name ?? "Client"} logo`} className="max-h-full max-w-full object-contain" />
            </div>
          ) : null}
        </div>
      )}

      <nav className={cn("flex-1 space-y-4 overflow-y-auto overflow-x-hidden pb-4", collapsed ? "scrollbar-none px-2" : "scrollbar-on-hover px-3")}>
        {groups.map((group) => (
          <div key={group.label}>
            {collapsed ? (
              <div className="mx-auto mb-1 h-px w-6 bg-sidebar-border" />
            ) : (
              <div className="px-2 pb-1.5 pt-1 text-[0.6rem] font-bold uppercase tracking-[0.18em] text-[var(--nav-group)]" data-nav-group>
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = path === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={(e) => { hideTip(); onNavigate?.(e); }}
                    {...tipProps(item.label)}
                    aria-label={collapsed ? item.label : undefined}
                    data-nav-active={active || undefined}
                    className={cn(
                      "relative flex items-center rounded-lg text-sm font-medium transition-all duration-150",
                      collapsed ? "justify-center py-2.5" : "gap-3 px-3 py-2.5",
                      active
                        ? "border border-primary/45 bg-primary/10 text-foreground shadow-[0_0_20px_-6px_var(--primary)]"
                        : "nav-item border border-transparent text-[var(--nav-text)]"
                    )}
                  >
                    <Icon className={cn("size-4 shrink-0", active ? "text-primary" : "")} />
                    {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
                    {!collapsed && item.badge ? (
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[0.65rem] font-semibold tabular-nums",
                          active ? "bg-primary/20 text-primary" : "bg-sidebar-accent text-sidebar-foreground/70"
                        )}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                    <LoadingHint />
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className={cn("border-t border-sidebar-border", collapsed ? "flex flex-col items-center gap-2 p-2" : "p-3")}>
        <div className={cn("flex items-center gap-3", collapsed && "flex-col gap-2")}>
          {/* Your picture and name: My Profile (Nov 2026). */}
          <Link href="/profile" className={cn("group flex min-w-0 flex-1 items-center gap-3 rounded-md -m-1 p-1 transition-colors hover:bg-sidebar-accent", collapsed && "flex-none")}
            title={collapsed ? "My Profile" : undefined} aria-label="My Profile" data-my-profile-link>
          <div className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-[var(--neon-cyan)] to-[var(--neon-blue)] text-xs font-bold text-[var(--background)]">
            {user?.photo_path ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl(user.photo_path)} alt="" className="size-full object-cover" data-my-avatar />
            ) : initials}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1 text-sm leading-tight">
              <div className="truncate font-medium text-sidebar-foreground">{name}</div>
              <div className="truncate text-xs text-sidebar-foreground/60">{ROLES[role]?.label}</div>
            </div>
          )}
          </Link>
          {/* Signing out asks first: the button is small and sits by the navigation. */}
          <button
            type="button"
            title={collapsed ? undefined : "Sign out"}
            aria-label="Sign out"
            {...tipProps("Sign out")}
            onClick={() => { hideTip(); setLeaving(true); }}
            className="signout-button flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <SignOutIcon />
          </button>
          <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Sign out of Lighthouse?"
            description="You will need your password, and your authenticator code if you use one, to sign back in.">
            {/* A plain form post (/auth/sign-out), not a Server Action: it works from a page opened before a deploy (Nov 2026). */}
            <form action="/auth/sign-out" method="post" onSubmit={forgetPushThenSubmit}>
              <Button type="submit" data-confirm><LogOut /> Sign out</Button>
            </form>
          </ConfirmDialog>
        </div>
      </div>
    </div>
  );
}
