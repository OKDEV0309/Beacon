"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlignJustify, ChevronLeft, ChevronRight, ClipboardList, Clock, Copy, Eraser, GripHorizontal, Keyboard, NotebookPen, PenLine, Plus, Trash2, Undo2, X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { usePhone } from "@/features/phone/phone";
import { cn } from "@/lib/utils";

/**
 * Scratchpad (Sean, Dec 2026: "a feature for the callers like a notepad … that you can type notes on (or even write on
 * if using a tablet or touch screen device) … it can stay up even when changing screens to the next lead … make it look
 * like a notepad with the ruler lines"): opened from the top bar by the phone, for the staff who call. A ruled page to
 * type on, or to write and draw on with a pen, a finger or the mouse; as many pages as they like; a time stamp that
 * names the business when a call is on, so a note can be matched to its call later.
 *
 * A page is lined, or the lead template (Sean, Dec 2026: the sheet managers are given in training, "to get them in the
 * habit of the basic info to gather on their calls"): Business Name, Contact, Dec Maker, X-Date, Carriers, Agent,
 * Employees, Autos and How Long with Agent, a block for each call, typed on or written on. A page switches between the
 * two whenever they like; what is on each is kept apart, so going back and forth loses nothing.
 *
 * Kept with their account (scratchpad_pages, theirs alone), so it follows them to another computer; a copy on this
 * computer too, so nothing typed is lost between saves or offline. Without the table yet (the code deployed before
 * migration 20270615 is run), on this computer only, and it says so.
 *
 * Its window stays up from one screen to the next (it lives with the workspace, as the phone does), and opens again
 * after a reload if it was open. Dragged by its title bar, resized from its corner; a sheet at the bottom on a phone.
 */

const Ctx = createContext(null);
/** { open, setOpen, toggle } for the staff who have it; null for everyone else. */
export const useScratchpad = () => useContext(Ctx);

const LINE = 28; // the ruled lines, and the text's line height
const TOP = 12; // the paper's margin above its first line
const EDGE = 8;
const SMALL = "(max-width: 640px)";
// The pens: "ink" is black on paper (light on the dark theme's paper).
const PENS = [["ink", "Black"], ["blue", "Blue"], ["red", "Red"]];
const PEN_COLOURS = { blue: "#2563eb", red: "#dc2626" };

const cacheKey = (userId) => `lighthouse-scratchpad:${userId}`;
const openKey = (userId) => `lighthouse-scratchpad-open:${userId}`;
const BOX_KEY = "lighthouse-scratchpad-box";

/** The database without a column yet (a migration not run): PostgREST's "not in the schema cache", or Postgres's own. */
const missingColumn = (error) => Boolean(error) && (error.code === "PGRST204" || error.code === "42703" || /column .* does not exist|schema cache/i.test(error.message ?? ""));

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) ?? "null"); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } },
};
// The lead template's lines, in the training sheet's order, Business Name on top (Sean, Dec 2026).
export const LEAD_FIELDS = [
  ["business", "Business Name"], ["contact", "Contact"], ["decMaker", "Dec Maker"], ["xdate", "X-Date"], ["carriers", "Carriers"],
  ["agent", "Agent"], ["employees", "Employees"], ["autos", "Autos"], ["howLong", "How Long with Agent"],
];
const ROW = 30; // a line of the template
const BLOCK_HEAD = 26;
const BLOCK_GAP = 14;
const BLOCK = BLOCK_HEAD + LEAD_FIELDS.length * ROW + BLOCK_GAP;
const MIN_BLOCKS = 3;
const blocksShown = (lead) => Math.max(MIN_BLOCKS, Number(lead?.n) || 0, lead?.blocks?.length ?? 0);
const filled = (b) => Boolean(b) && LEAD_FIELDS.some(([k]) => String(b[k] ?? "").trim());
/** The template's blocks as text: each filled line as "Label: what was typed", a blank line between calls. */
export const leadText = (lead) => (lead?.blocks ?? []).filter(filled)
  .map((b) => LEAD_FIELDS.filter(([k]) => String(b[k] ?? "").trim()).map(([k, l]) => `${l}: ${String(b[k]).trim()}`).join("\n"))
  .join("\n\n");

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
const blank = (kind = "lines") => ({ key: newKey(), id: null, kind, body: "", ink: [], lead: {}, rev: 0 });
const isLead = (p) => p?.kind === "lead";
const isEmpty = (p) => !p.body && !p.ink?.length && !p.lead?.ink?.length && !(p.lead?.blocks ?? []).some(filled);
/** What is drawn on the page as it shows now (the template keeps its own), and the change that sets it. */
const inkOf = (p) => (isLead(p) ? p.lead?.ink ?? [] : p?.ink ?? []);
const withInk = (p, ink) => (isLead(p) ? { lead: { ...p.lead, ink } } : { ink });

export function ScratchpadProvider({ userId, children }) {
  const [open, setOpenState] = useState(false);
  // Open again after a reload if it was open.
  useEffect(() => { setOpenState(store.get(openKey(userId)) === 1); }, [userId]);
  const setOpen = useCallback((v) => {
    setOpenState((was) => {
      const next = Boolean(typeof v === "function" ? v(was) : v);
      store.set(openKey(userId), next ? 1 : null);
      return next;
    });
  }, [userId]);
  const value = useMemo(() => ({ open, setOpen, toggle: () => setOpen((o) => !o) }), [open, setOpen]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {open ? <ScratchpadWindow userId={userId} onClose={() => setOpen(false)} /> : null}
    </Ctx.Provider>
  );
}

/**
 * The pages: read from the account (and this computer's copy first, so they show at once), each saved a moment after
 * it changes. `status`: "loading" | "saving" | "saved" | "local" (this computer only) | "error".
 */
function useNotebook(userId) {
  const supabase = useMemo(() => createClient(), []);
  const [pages, setPages] = useState(null);
  const [at, setAt] = useState(0);
  const [status, setStatus] = useState("loading");
  const pagesRef = useRef(null);
  pagesRef.current = pages;
  const localOnly = useRef(false);
  // The account takes the lead template too (migration 20270616100000); until then a template page stays on this computer.
  const templates = useRef(true);
  const ids = useRef(new Map()); // page key → its row, as soon as it is made (before the next render)
  const timers = useRef(new Map());
  const inflight = useRef(new Map());

  // This computer's copy, on every change.
  useEffect(() => {
    if (pages) store.set(cacheKey(userId), { pages, at });
  }, [pages, at, userId]);

  const save = useCallback(async (key) => {
    const list = pagesRef.current ?? [];
    const p = list.find((x) => x.key === key);
    if (!p) return;
    if (localOnly.current) return setStatus("local");
    const id = p.id ?? ids.current.get(key) ?? null;
    if (!id && isEmpty(p)) return; // a page never written on isn't kept
    setStatus("saving");
    const write = (fields) => (id
      ? supabase.from("scratchpad_pages").update(fields).eq("id", id).select("id").maybeSingle()
      : supabase.from("scratchpad_pages").insert(fields).select("id").single());
    const basic = { position: list.indexOf(p), body: p.body, ink: p.ink };
    let res = templates.current ? await write({ ...basic, kind: p.kind ?? "lines", lead: p.lead ?? {} }) : null;
    if (!res || missingColumn(res.error)) {
      templates.current = false;
      res = await write(basic);
    }
    if (res.error || !res.data) {
      console.error("[scratchpad] not saved", res.error?.message);
      return setStatus("error");
    }
    ids.current.set(key, res.data.id);
    const rev = p.rev;
    setPages((l) => l?.map((x) => (x.key === key ? { ...x, id: res.data.id, dirty: x.rev === rev ? false : x.dirty } : x)));
    setStatus(!templates.current && (isLead(p) || p.lead?.blocks?.length || p.lead?.ink?.length) ? "local" : "saved");
  }, [supabase]);

  // One save at a time for a page (a second insert would make it twice); a change meanwhile saves again after.
  const run = useCallback(async (key) => {
    if (inflight.current.has(key)) return void inflight.current.set(key, true);
    inflight.current.set(key, false);
    try { await save(key); } finally {
      const again = inflight.current.get(key);
      inflight.current.delete(key);
      if (again) run(key);
    }
  }, [save]);

  const schedule = useCallback((key, ms = 700) => {
    clearTimeout(timers.current.get(key));
    timers.current.set(key, setTimeout(() => { timers.current.delete(key); run(key); }, ms));
  }, [run]);

  // Saved now: what is waiting, when the page is left or the window closed.
  const flush = useCallback(() => {
    for (const [key, t] of timers.current) { clearTimeout(t); run(key); }
    timers.current.clear();
  }, [run]);
  useEffect(() => {
    const onHide = () => flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [flush]);

  useEffect(() => {
    let cancelled = false;
    const cached = store.get(cacheKey(userId));
    const cachedPages = Array.isArray(cached?.pages) ? cached.pages.filter((p) => p?.key) : [];
    if (cachedPages.length) {
      setPages(cachedPages);
      setAt(Math.min(Math.max(0, cached.at ?? 0), cachedPages.length - 1));
    }
    (async () => {
      const read = (cols) => supabase.from("scratchpad_pages").select(cols).order("position").order("id");
      let { data, error } = await read("id, body, ink, kind, lead");
      if (missingColumn(error)) {
        templates.current = false;
        ({ data, error } = await read("id, body, ink"));
      }
      if (cancelled) return;
      if (error) {
        localOnly.current = true;
        setStatus("local");
        if (!cachedPages.length) setPages([blank()]);
        return;
      }
      // The account's pages; this computer's where they changed and weren't saved yet, and any made here meanwhile.
      const changed = new Map(cachedPages.filter((p) => p.id && p.dirty).map((p) => [p.id, p]));
      const keyOf = new Map(cachedPages.filter((p) => p.id).map((p) => [p.id, p.key]));
      let list = data.map((r) => changed.get(r.id) ?? {
        key: keyOf.get(r.id) ?? `db-${r.id}`, id: r.id, body: r.body ?? "", ink: Array.isArray(r.ink) ? r.ink : [], rev: 0,
        // Before the template migration: as this computer last had it.
        ...(templates.current
          ? { kind: r.kind === "lead" ? "lead" : "lines", lead: r.lead && typeof r.lead === "object" ? r.lead : {} }
          : { kind: cachedPages.find((c) => c.id === r.id)?.kind ?? "lines", lead: cachedPages.find((c) => c.id === r.id)?.lead ?? {} }),
      });
      list = [...list, ...cachedPages.filter((p) => !p.id && !isEmpty(p))];
      if (!list.length) list = [blank()];
      list.forEach((p) => p.id && ids.current.set(p.key, p.id));
      setPages(list);
      setAt((a) => Math.min(a, list.length - 1));
      setStatus(templates.current || !list.some(isLead) ? "saved" : "local");
      list.filter((p) => p.dirty || (!p.id && !isEmpty(p))).forEach((p) => schedule(p.key, 50));
    })();
    return () => { cancelled = true; };
  }, [userId, supabase, schedule]);

  const update = useCallback((key, patch) => {
    setPages((l) => l?.map((p) => (p.key === key ? { ...p, ...patch, dirty: true, rev: (p.rev ?? 0) + 1 } : p)));
    schedule(key);
  }, [schedule]);

  const add = useCallback((kind = "lines") => {
    const n = pagesRef.current?.length ?? 0;
    const p = blank(kind);
    setPages((l) => [...(l ?? []), p]);
    setAt(n);
  }, []);

  const remove = useCallback(async (key) => {
    const p = pagesRef.current?.find((x) => x.key === key);
    if (!p) return;
    clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    const id = p.id ?? ids.current.get(key);
    const rest = pagesRef.current.filter((x) => x.key !== key);
    const next = rest.length ? rest : [blank()];
    setPages(next);
    setAt((a) => Math.min(a, next.length - 1));
    if (id && !localOnly.current) {
      const { error } = await supabase.from("scratchpad_pages").delete().eq("id", id);
      if (error) toast.error("The page couldn't be deleted.", { description: error.message });
    }
  }, [supabase]);

  return { pages, at, setAt, status, update, add, remove };
}

export function ScratchpadWindow({ userId, onClose }) {
  const book = useNotebook(userId);
  const phone = usePhone();
  const page = book.pages?.[book.at] ?? null;
  const [mode, setMode] = useState("type");
  const [pen, setPen] = useState("ink");
  const [erasing, setErasing] = useState(false);
  const [asking, setAsking] = useState(null); // "page" | "ink": a delete waiting for a yes
  const textRef = useRef(null);
  const [scrollTo, setScrollTo] = useState(0); // asks the page to show its last block (a lead added)
  useEffect(() => setAsking(null), [book.at]);

  // Where it is and how big: remembered; a sheet at the bottom on a phone.
  const [small, setSmall] = useState(false);
  const [box, setBox] = useState(null);
  const winRef = useRef(null);
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(SMALL);
    const on = () => setSmall(mq.matches);
    on();
    mq.addEventListener("change", on);
    const saved = store.get(BOX_KEY);
    const w = Math.min(Math.max(300, saved?.w ?? 430), window.innerWidth - 2 * EDGE);
    const h = Math.min(Math.max(340, saved?.h ?? 540), window.innerHeight - 2 * EDGE);
    setBox(fit({ x: saved?.x ?? window.innerWidth - w - 16, y: saved?.y ?? 72, w, h }));
    return () => mq.removeEventListener("change", on);
  }, []);
  const fit = (b) => ({
    ...b,
    x: Math.round(Math.min(Math.max(EDGE, b.x), Math.max(EDGE, window.innerWidth - b.w - EDGE))),
    y: Math.round(Math.min(Math.max(EDGE, b.y), Math.max(EDGE, window.innerHeight - b.h - EDGE))),
  });
  useEffect(() => {
    const onResize = () => setBox((b) => (b ? fit(b) : b));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  // Resized from its corner (the browser's own handle): kept.
  useEffect(() => {
    const el = winRef.current;
    if (!el || small) return undefined;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setBox((b) => {
        if (!b || (Math.abs(b.w - r.width) < 1 && Math.abs(b.h - r.height) < 1)) return b;
        const next = { ...b, w: Math.round(r.width), h: Math.round(r.height) };
        store.set(BOX_KEY, next);
        return next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [small, box != null]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDragStart = (e) => {
    if (small || e.button !== 0 || !(e.target instanceof Element) || e.target.closest("button, input, a")) return;
    drag.current = { dx: e.clientX - box.x, dy: e.clientY - box.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };
  const onDragMove = (e) => {
    if (drag.current) setBox((b) => fit({ ...b, x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }));
  };
  const onDragEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    setBox((b) => { store.set(BOX_KEY, b); return b; });
  };

  // The time, and the business when a call is on: on a line of its own where the cursor is.
  const stamp = () => {
    if (!page) return;
    setMode("type");
    const when = new Date().toLocaleString("en-US", { weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })
      .replace(/[\u202f\u00a0]/g, " ");
    const line = `— ${when}${phone?.onCall?.co ? ` · ${phone.onCall.co}` : ""}`;
    const ta = textRef.current;
    const body = page.body;
    const at = ta && document.activeElement === ta ? ta.selectionStart : body.length;
    const before = body.slice(0, at);
    const after = body.slice(at);
    const text = `${before && !before.endsWith("\n") ? "\n" : ""}${line}\n`;
    book.update(page.key, { body: before + text + after });
    requestAnimationFrame(() => {
      const t = textRef.current;
      if (!t) return;
      t.focus();
      t.setSelectionRange(before.length + text.length, before.length + text.length);
    });
  };
  const copyText = isLead(page) ? leadText(page.lead) : page?.body ?? "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      toast.success("Copied the page's text");
    } catch {
      toast.error("The text couldn't be copied.");
    }
  };

  const status = {
    loading: "Opening…",
    saving: "Saving…",
    saved: "Saved",
    local: "On this computer only",
    error: "Not saved yet — kept here",
  }[book.status];

  if (!box && !small) return null;
  const count = book.pages?.length ?? 0;
  const tool = "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40";

  return (
    <section ref={winRef} aria-label="Scratchpad" data-scratchpad-window data-scratchpad-mode={mode}
      // Over the page and over an open dialog, and still pressable (as the phone; dialog.jsx turns the page's pointer events off).
      style={{ pointerEvents: "auto", ...(small ? {} : { left: box.x, top: box.y, width: box.w, height: box.h }) }}
      className={cn("fixed z-[58] flex flex-col overflow-hidden rounded-xl border border-[var(--panel-border)] bg-card shadow-2xl animate-pop-in print:hidden",
        small ? "inset-x-2 bottom-2 h-[70svh]" : "min-h-[340px] min-w-[300px] max-h-[calc(100svh-1rem)] max-w-[calc(100vw-1rem)] resize")}>
      {/* The title bar: dragged to move it. */}
      <header onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
        title={small ? undefined : "Drag to move it · drag the bottom-right corner to resize"}
        className={cn("flex items-center gap-1.5 border-b border-[var(--panel-border)] bg-amber-300/90 px-2 py-1.5 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100",
          !small && "touch-none", !small && (dragging ? "cursor-grabbing select-none" : "cursor-grab"))}>
        {!small ? <GripHorizontal className="size-4 shrink-0 opacity-60" aria-hidden /> : null}
        <NotebookPen className="size-4 shrink-0" aria-hidden />
        <span className="text-sm font-semibold">Scratchpad</span>
        <span className={cn("ml-1 min-w-0 truncate text-[0.68rem]", book.status === "error" ? "font-bold" : "font-medium opacity-75")}
          data-scratchpad-status={book.status}
          title={book.status === "local" ? "Kept in this browser until the Scratchpad is set up on the server"
            : book.status === "error" ? "Saved again with your next change; kept on this computer meanwhile" : undefined}>
          {status}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button type="button" className={cn(tool, "text-current")} onClick={() => book.setAt((a) => Math.max(0, a - 1))} disabled={book.at === 0}
            aria-label="Previous page" title="Previous page" data-scratchpad-prev><ChevronLeft className="size-4" /></button>
          <span className="min-w-[2.6rem] text-center text-xs font-semibold tabular-nums" data-scratchpad-page={`${book.at + 1}/${count}`}>
            {count ? `${book.at + 1} / ${count}` : "…"}
          </span>
          <button type="button" className={cn(tool, "text-current")} onClick={() => book.setAt((a) => Math.min(count - 1, a + 1))} disabled={book.at >= count - 1}
            aria-label="Next page" title="Next page" data-scratchpad-next><ChevronRight className="size-4" /></button>
          <button type="button" className={cn(tool, "text-current")} onClick={() => book.add(page?.kind)} disabled={!book.pages}
            aria-label="New page" title={isLead(page) ? "New page (a lead template)" : "New page"} data-scratchpad-new><Plus className="size-4" /></button>
          <button type="button" className={cn(tool, "text-current")} onClick={onClose} aria-label="Close the scratchpad" title="Close (your pages are kept)" data-scratchpad-close>
            <X className="size-4" />
          </button>
        </div>
      </header>

      {/* The tools: type or draw, and what each has. */}
      <div className="flex min-h-10 flex-wrap items-center gap-1 border-b border-[var(--panel-border)] px-2 py-1">
        {asking ? (
          <div className="flex w-full items-center gap-2 text-xs" data-scratchpad-confirm={asking}>
            <span className="font-medium">{asking === "page" ? `Delete page ${book.at + 1}?` : "Clear the drawing on this page?"}</span>
            <button type="button" className="ml-auto rounded-md bg-rose-600 px-2 py-1 font-semibold text-white hover:bg-rose-700" data-scratchpad-confirm-yes
              onClick={() => {
                if (asking === "page") book.remove(page.key);
                else book.update(page.key, withInk(page, []));
                setAsking(null);
              }}>
              {asking === "page" ? "Delete" : "Clear"}
            </button>
            <button type="button" className="rounded-md px-2 py-1 font-semibold hover:bg-muted" onClick={() => setAsking(null)}>Keep</button>
          </div>
        ) : (
          <>
            <div role="radiogroup" aria-label="Type or draw" className="flex rounded-md border border-[var(--panel-border)] p-0.5">
              {[["type", "Type", Keyboard], ["draw", "Draw", PenLine]].map(([m, label, Icon]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} data-scratchpad-tool={m}
                  onClick={() => { setMode(m); setErasing(false); }}
                  className={cn("flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold transition-colors",
                    mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                  <Icon className="size-3.5" aria-hidden />{label}
                </button>
              ))}
            </div>
            {mode === "draw" ? (
              <>
                {PENS.map(([k, label]) => (
                  <button key={k} type="button" aria-label={`${label} pen`} title={`${label} pen`} aria-pressed={!erasing && pen === k} data-scratchpad-pen={k}
                    onClick={() => { setPen(k); setErasing(false); }}
                    className={cn("ml-0.5 size-5 rounded-full ring-offset-2 ring-offset-card transition-shadow", !erasing && pen === k ? "ring-2 ring-primary" : "ring-1 ring-[var(--panel-border)]",
                      k === "ink" && "bg-gray-900 dark:bg-gray-100")}
                    style={k === "ink" ? undefined : { background: PEN_COLOURS[k] }} />
                ))}
                <button type="button" className={cn(tool, "ml-1", erasing && "bg-muted text-foreground")} aria-pressed={erasing} onClick={() => setErasing((v) => !v)}
                  aria-label="Eraser" title="Eraser: rub out what you drew" data-scratchpad-eraser><Eraser className="size-4" /></button>
                <button type="button" className={tool} disabled={!inkOf(page).length} onClick={() => book.update(page.key, withInk(page, inkOf(page).slice(0, -1)))}
                  aria-label="Undo the last line drawn" title="Undo the last line drawn" data-scratchpad-undo><Undo2 className="size-4" /></button>
                <button type="button" className={cn(tool, "w-auto px-1.5 text-xs font-medium")} disabled={!inkOf(page).length} onClick={() => setAsking("ink")}
                  data-scratchpad-clear-ink>Clear</button>
              </>
            ) : (
              <>
                {!isLead(page) ? (
                  <button type="button" className={cn(tool, "w-auto gap-1 px-1.5 text-xs font-medium")} onClick={stamp} disabled={!page}
                    title={phone?.onCall?.co ? `Today's date and time, and ${phone.onCall.co}` : "Today's date and time"} data-scratchpad-stamp>
                    <Clock className="size-3.5" aria-hidden />Time stamp
                  </button>
                ) : null}
                <button type="button" className={tool} onClick={copy} disabled={!copyText} aria-label="Copy the page's text" title="Copy the page's text" data-scratchpad-copy>
                  <Copy className="size-4" />
                </button>
              </>
            )}
            <button type="button" className={cn(tool, "ml-auto hover:text-rose-600")} disabled={!page || (count === 1 && isEmpty(page))} onClick={() => setAsking("page")}
              aria-label="Delete this page" title="Delete this page" data-scratchpad-delete><Trash2 className="size-4" /></button>
          </>
        )}
      </div>

      {page ? (
        <Paper key={`${page.key}:${page.kind ?? "lines"}`} page={page} mode={mode} pen={pen} erasing={erasing} textRef={textRef} scrollTo={scrollTo}
          onText={(body) => book.update(page.key, { body })} onInk={(ink) => book.update(page.key, withInk(page, ink))}
          onLead={(lead) => book.update(page.key, { lead })} />
      ) : (
        <div className="scratch-paper flex-1" aria-busy="true" />
      )}

      {/* The page's kind (Sean, Dec 2026): lined, or the lead template, "then they can revert back to the normal one with
          lines whenever they want". */}
      <footer className="flex items-center gap-2 border-t border-[var(--panel-border)] px-2 py-1">
        <div role="radiogroup" aria-label="Page" className="flex rounded-md border border-[var(--panel-border)] p-0.5">
          {[["lines", "Lined", AlignJustify], ["lead", "Lead template", ClipboardList]].map(([k, label, Icon]) => (
            <button key={k} type="button" role="radio" aria-checked={(page?.kind ?? "lines") === k} data-scratchpad-kind={k} disabled={!page}
              onClick={() => page && page.kind !== k && book.update(page.key, { kind: k })}
              className={cn("flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold transition-colors",
                (page?.kind ?? "lines") === k ? "bg-amber-300 text-amber-950 dark:bg-amber-500/40 dark:text-amber-50" : "text-muted-foreground hover:text-foreground")}>
              <Icon className="size-3.5" aria-hidden />{label}
            </button>
          ))}
        </div>
        {isLead(page) ? (
          <button type="button" className="ml-auto flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            data-scratchpad-add-lead onClick={() => {
              book.update(page.key, { lead: { ...page.lead, n: blocksShown(page.lead) + 1 } });
              setScrollTo((n) => n + 1);
            }}>
            <Plus className="size-3.5" aria-hidden />Add another lead
          </button>
        ) : null}
      </footer>
    </section>
  );
}

/** The lowest point drawn on a page: the paper grows to keep it in view. */
const inkBottom = (ink) => ink.reduce((m, s) => s.p.reduce((n, [, y]) => Math.max(n, y), m), 0);

/**
 * A page: ruled paper (or the lead template), what was typed on it, and what was drawn over it (a canvas the size of
 * the page, so the two scroll together). Drawing takes the pen, the mouse or a finger; once a pen has been used here,
 * a finger scrolls instead (a palm on a tablet doesn't draw).
 */
function Paper({ page, mode, pen, erasing, textRef, scrollTo, onText, onInk, onLead }) {
  const template = isLead(page);
  const ink = inkOf(page);
  const scrollRef = useRef(null);
  const canvasRef = useRef(null);
  const paperRef = useRef(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [textH, setTextH] = useState(0);
  const [theme, setTheme] = useState(0);
  const [sawPen, setSawPen] = useState(false);
  const stroke = useRef(null); // the line being drawn
  const rubbed = useRef(null); // while erasing: the lines rubbed out so far

  const shown = template ? blocksShown(page.lead) : 0;
  const content = template ? TOP + shown * BLOCK + LINE : textH + LINE;
  const H = Math.max(view.h, content, inkBottom(ink) + (mode === "draw" ? LINE * 6 : LINE));
  // A lead added: the new block brought into view.
  const firstScroll = useRef(scrollTo);
  useEffect(() => {
    if (scrollTo === firstScroll.current || !template) return;
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: TOP + (shown - 1) * BLOCK - 8, behavior: "smooth" });
  }, [scrollTo]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // How tall the text is, so the paper is at least that.
  useLayoutEffect(() => {
    const ta = textRef.current;
    if (!ta || template) return;
    ta.style.height = "0px";
    setTextH(ta.scrollHeight);
    ta.style.height = "";
  }, [page.body, view.w, textRef, template]);
  // Drawn again when the theme changes (black ink turns light on the dark paper).
  useEffect(() => {
    const mo = new MutationObserver(() => setTheme((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => mo.disconnect();
  }, []);

  const colour = useCallback((c) => PEN_COLOURS[c]
    ?? ((paperRef.current && getComputedStyle(paperRef.current).getPropertyValue("--scratch-ink").trim()) || "#1f2937"), []);
  const line = useCallback((ctx, s) => {
    const p = s.p;
    ctx.strokeStyle = colour(s.c);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = s.w;
    if (p.length === 1) {
      ctx.beginPath();
      ctx.arc(p[0][0], p[0][1], s.w / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length - 1; i++) {
      ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    }
    ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    ctx.stroke();
  }, [colour]);
  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !view.w) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(view.w * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(view.w * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, H);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ink.forEach((s, i) => { if (!rubbed.current?.has(i)) line(ctx, s); });
    if (stroke.current) line(ctx, stroke.current);
  }, [ink, view.w, H, line]);
  useEffect(() => { redraw(); }, [redraw, theme]);

  const point = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10];
  };
  const rub = (e) => {
    const [x, y] = point(e);
    ink.forEach((s, i) => {
      if (!rubbed.current.has(i) && s.p.some(([px, py]) => (px - x) ** 2 + (py - y) ** 2 < 144)) rubbed.current.add(i);
    });
    redraw();
  };
  const onDown = (e) => {
    if (mode !== "draw") return;
    if (e.pointerType === "pen" && !sawPen) setSawPen(true);
    if (e.pointerType === "touch" && sawPen) return; // a palm or finger on a pen tablet: it scrolls
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
    if (erasing) {
      rubbed.current = new Set();
      rub(e);
      return;
    }
    const w = e.pointerType === "pen" ? Math.round((1.3 + (e.pressure || 0.5) * 2.4) * 10) / 10 : e.pointerType === "touch" ? 2.6 : 2.2;
    stroke.current = { c: pen, w, p: [point(e)] };
    redraw();
  };
  const onMove = (e) => {
    if (rubbed.current) return rub(e);
    const s = stroke.current;
    if (!s) return;
    for (const ev of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) {
      const q = point(ev);
      const last = s.p[s.p.length - 1];
      if ((q[0] - last[0]) ** 2 + (q[1] - last[1]) ** 2 >= 2.25) s.p.push(q);
    }
    redraw();
  };
  const onUp = () => {
    if (rubbed.current) {
      const gone = rubbed.current;
      rubbed.current = null;
      if (gone.size) onInk(ink.filter((_, i) => !gone.has(i)));
      return;
    }
    const s = stroke.current;
    stroke.current = null;
    if (s) onInk([...ink, s]);
  };

  return (
    <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" data-scratchpad-paper>
      <div ref={paperRef} className={cn("scratch-paper relative", template && "scratch-plain")}
        style={{ height: H, ...(template ? {} : { backgroundPosition: `0 0, 0 ${TOP}px` }) }}>
        {template ? (
          <LeadTemplate lead={page.lead} shown={shown} readOnly={mode === "draw"} onChange={onLead} />
        ) : (
          <textarea ref={textRef} value={page.body} onChange={(e) => onText(e.target.value)} spellCheck
            aria-label="Your notes" data-scratchpad-text readOnly={mode === "draw"}
            placeholder={mode === "type" ? "Type your notes…" : undefined}
            className="absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent pl-[3.4rem] pr-4 text-[15px] text-[var(--scratch-text)] outline-none placeholder:text-[var(--scratch-text)]/35"
            style={{ lineHeight: `${LINE}px`, paddingTop: TOP }} />
        )}
        <canvas ref={canvasRef} aria-label={mode === "draw" ? "Drawing area: write or draw with a pen, a finger or the mouse" : undefined}
          data-scratchpad-canvas data-strokes={ink.length}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          className={cn("absolute left-0 top-0", mode === "draw" ? (erasing ? "cursor-cell" : "cursor-crosshair") : "pointer-events-none")}
          style={{ width: view.w || "100%", height: H, touchAction: mode === "draw" && !sawPen ? "none" : "pan-y" }} />
      </div>
    </div>
  );
}

/**
 * The lead template (Sean, Dec 2026, from the managers' training sheet): a block for each call, each line labelled as
 * on the sheet, typed on or written on (the drawing lies over it). On a fixed grid (ROW, BLOCK), so what is written
 * stays on its line. Enter moves to the next line.
 */
function LeadTemplate({ lead, shown, readOnly, onChange }) {
  const blocks = lead?.blocks ?? [];
  const set = (i, k, v) => {
    const next = Array.from({ length: Math.max(blocks.length, i + 1) }, (_, j) => ({ ...(blocks[j] ?? {}) }));
    next[i][k] = v;
    onChange({ ...lead, blocks: next });
  };
  const onKey = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = [...e.currentTarget.closest("[data-scratchpad-template]").querySelectorAll("input")];
    all[all.indexOf(e.currentTarget) + 1]?.focus();
  };
  return (
    <div className="absolute inset-x-0 top-0 px-3" style={{ paddingTop: TOP }} data-scratchpad-template>
      {Array.from({ length: shown }, (_, i) => (
        <fieldset key={i} className="m-0 min-w-0 border-0 p-0" style={{ height: BLOCK }} data-scratchpad-lead={i + 1}>
          <legend className="sr-only">Lead {i + 1}</legend>
          <div aria-hidden className="flex items-end text-[0.62rem] font-bold uppercase tracking-[0.16em] text-[var(--scratch-text)]/45" style={{ height: BLOCK_HEAD }}>
            Lead {i + 1}
          </div>
          {LEAD_FIELDS.map(([k, label]) => (
            <label key={k} className="flex min-w-0 items-end gap-2" style={{ height: ROW }}>
              <span className="w-[9.4rem] shrink-0 pb-1 text-[13px] font-bold text-[var(--scratch-text)]">{label}:</span>
              <input value={blocks[i]?.[k] ?? ""} onChange={(e) => set(i, k, e.target.value)} onKeyDown={onKey} readOnly={readOnly} maxLength={200}
                data-scratchpad-field={k} autoComplete="off" spellCheck={false}
                className="h-full min-w-0 flex-1 border-0 border-b-[1.5px] border-[var(--scratch-line)] bg-transparent px-1 pb-0.5 pt-2 text-[14px] text-[var(--scratch-text)] outline-none focus:border-primary" />
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
