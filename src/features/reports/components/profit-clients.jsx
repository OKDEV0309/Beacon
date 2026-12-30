"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/field";
import { Table, TableBody, TableHeader } from "@/components/ui/table";
import { pageNumbers } from "@/lib/paging";
import { cn } from "@/lib/utils";

const PER_PAGE = [10, 20, 50, 100];
const pageButton = "flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs font-semibold tabular-nums transition-colors";

/**
 * Contracts & Profit's clients, found by typing (Sean, Dec 2026: "a search box to type in a client to easily jump to
 * what we're looking for"): every word typed, in the client's name or one of its projects'. A page of clients at a
 * time (Dec 2026), each with all its projects, never split across two pages; finding one starts again from page 1.
 *   head     the headings' row
 *   groups   [{ id, search, rows }]: each client's rows, drawn by the page
 */
export default function ProfitClients({ head, groups, className }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [per, setPer] = useState(PER_PAGE[0]);
  const top = useRef(null);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? groups.filter((g) => words.every((w) => g.search.toLowerCase().includes(w))) : groups;
  const pages = Math.max(1, Math.ceil(found.length / per));
  const at = Math.min(page, pages);
  const shown = found.slice((at - 1) * per, at * per);
  useEffect(() => setPage(1), [q, per]);
  const go = (n) => {
    setPage(n);
    // Back to the top of the table, not left at the bottom of the page just read.
    if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const step = (n, label, children, disabled) => (
    <button type="button" disabled={disabled} onClick={() => go(n)} aria-label={label}
      className={cn(pageButton, "border-[var(--panel-border)]", disabled ? "text-muted-foreground/40" : "text-muted-foreground hover:border-primary/40 hover:text-primary")}>
      {children}
    </button>
  );

  return (
    <>
      <div ref={top} className="flex scroll-mt-4 flex-wrap items-center gap-3 border-b border-[var(--panel-border)] px-5 py-2.5">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client or project" aria-label="Find a client or project" className="pl-8" data-profit-search />
        </div>
        {words.length ? (
          <button type="button" onClick={() => setQ("")} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><X className="size-3.5" /> Clear</button>
        ) : null}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{found.length}{words.length ? ` of ${groups.length}` : ""} client{groups.length === 1 ? "" : "s"}</span>
      </div>
      <Table className={className}>
        <TableHeader>{head}</TableHeader>
        <TableBody>{shown.map((g) => g.rows)}</TableBody>
      </Table>
      {found.length === 0 ? <p className="p-5 text-sm text-muted-foreground">{words.length ? "No client or project matches." : "No projects with work or money in these days."}</p> : null}
      {found.length > PER_PAGE[0] ? (
        <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-t border-[var(--panel-border)] px-5 py-3" data-profit-pager>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2">
              <span className="eyebrow">Clients per page</span>
              <Select value={String(per)} onChange={(e) => setPer(Number(e.target.value))} aria-label="Clients per page" className="h-8 w-auto min-w-20 text-xs" data-profit-per>
                {PER_PAGE.map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </label>
            <span className="text-xs text-muted-foreground" data-profit-page={at}>
              Page {at} of {pages} · clients {(at - 1) * per + 1}–{Math.min(at * per, found.length)} of {found.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {step(at - 1, "Previous page", <ChevronLeft className="size-3.5" />, at <= 1)}
            {pageNumbers(at, pages).map((n, i) =>
              n === "…" ? (
                <span key={`gap-${i}`} className="px-1 text-xs text-muted-foreground">…</span>
              ) : n === at ? (
                <span key={n} aria-current="page" className={cn(pageButton, "border-primary bg-primary/10 text-primary")}>{n}</span>
              ) : (
                <Fragment key={n}>{step(n, `Page ${n}`, n, false)}</Fragment>
              ),
            )}
            {step(at + 1, "Next page", <ChevronRight className="size-3.5" />, at >= pages)}
          </div>
        </nav>
      ) : null}
    </>
  );
}
