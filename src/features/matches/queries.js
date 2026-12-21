/** The Match Tool (Sean, Nov 2026): what the database finds. */

import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * match_summary(): each active project's goal, leads, developed and matched since its start, its
 * client's Sales Rep, and its matches by renewal month as last counted (counted_at: when; Dec 2026,
 * so the page opens at once; see refreshMatchCounts).
 */
export async function getMatchSummary() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("match_summary");
  if (error) throw error;
  return (data ?? []).map((r) => ({ ...r, leads: Number(r.leads), developed: Number(r.developed), matched: Number(r.matched), matches: Number(r.matches) }));
}

/** How old the kept match counts may grow before the page has them counted again, behind it. */
export const MATCH_COUNTS_FRESH_MS = 10 * 60_000;

/**
 * Count the matches again and keep them (match_counts_refresh(): the active projects in
 * `projectIds`, or all). With the service role, the only one it's granted to: from the page, after
 * it's been sent (no signed-in person there), or once an administrator has been checked. Returns an
 * error message, or null.
 */
export async function refreshMatchCounts(projectIds = null) {
  const admin = createAdminClient();
  if (!admin) return "No service-role key: the match counts can't be counted again.";
  const { error } = await admin.rpc("match_counts_refresh", { p_projects: projectIds });
  return error?.message ?? null;
}

/** project_matches(): a project's names we have elsewhere with a renewal date, the record matched, soonest renewal first. */
export async function getProjectMatches(projectId) {
  const supabase = await createClient();
  // A thousand at a time: a request returns no more (Sean's 1,417 came back as 1,000; Nov 2026).
  const rows = [];
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await supabase.rpc("project_matches", { p_project: projectId }).range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return rows;
}

/**
 * The call results a match's record may have (Sean, Nov 2026): every result's name, A to Z (one
 * name stands for it on both lists), and those left out, so Lead-Disco# and the like bring nothing in.
 */
export async function getMatchResults() {
  const supabase = await createClient();
  const [{ data: results, error }, { data: excluded, error: e2 }] = await Promise.all([
    supabase.from("call_results").select("name, project_type").order("name"),
    supabase.rpc("match_excluded_results"),
  ]);
  if (error) throw error;
  if (e2) throw e2;
  const types = new Map();
  for (const r of results ?? []) types.set(r.name, [...(types.get(r.name) ?? []), r.project_type]);
  return {
    names: [...types].map(([name, t]) => ({ name, types: t.sort() })).sort((a, b) => a.name.localeCompare(b.name)),
    excluded: excluded ?? [],
  };
}
