"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, FileWarning, Loader2, Lock, Minus, MoveHorizontal, Plus, Printer, RotateCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import "./pdf-viewer.css";

/**
 * A PDF drawn by Lighthouse itself (Dec 2026), in place of the browser's own
 * viewer, which looked out of place in the file viewer: the pages one under
 * another at the width of the window, and a bar in Lighthouse's style with the
 * page number (type one to go there), zoom (also Ctrl + the wheel), fit to
 * width, turn, find (Ctrl+F; the words found are marked on the page) and
 * print. Its words can be selected and copied. Pages are drawn as they come
 * near, so a long file opens as fast as a short one.
 *
 * The engine is Mozilla's PDF.js (pdfjs-dist), loaded only when a PDF is
 * opened; it reads the file in a worker of its own (pdf.worker.js) and finds
 * its fonts and image decoders in public/pdfjs (scripts/pdfjs-assets.mjs).
 *
 *   src     where the file is read from (/api/files/<id>)
 *   name    the file's name, for the print window
 *
 * A file it can't read says "The file could not be opened." (Dec 2026: the
 * browser's own viewer, tried first, showed such a file as a blank page), and
 * why is told to the server (client_errors), so it can be looked into.
 */

const ASSETS = "/pdfjs/";
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const PAD = 16; // around the pages
const GAP = 12; // between them
// The most pixels one page's picture may have: iPhones and iPads refuse a
// canvas past 16.7 million. Past it a page is drawn coarser and stretched.
const MAX_PIXELS = 16_000_000;
const REDRAW_MS = 150; // a zoom settles before the pages are drawn again

let engine; // the PDF.js module, once loaded
function loadEngine() {
  engine ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerPort ??= new Worker(new URL("./pdf.worker.js", import.meta.url), { type: "module" });
    return pdfjs;
  }).catch((e) => {
    engine = undefined;
    throw e;
  });
  return engine;
}

// Where each page starts, from the top of the scrolled area.
function topsOf(sizes, scale, turned) {
  const tops = [];
  let y = PAD;
  for (const s of sizes) {
    tops.push(y);
    y += (turned ? s.w : s.h) * scale + GAP;
  }
  return tops;
}

// The page shown at a scroll position: the one at a third of the way down.
function pageAt(tops, y) {
  let page = 1;
  for (let i = 0; i < tops.length; i += 1) if (tops[i] <= y) page = i + 1;
  return page;
}

const clampZoom = (z) => Math.min(ZOOMS.at(-1), Math.max(ZOOMS[0], z));

// Why a file couldn't be read, kept in client_errors: the error, how big the
// file came, and how it starts ("%PDF-1.7", or "<html" for a page that isn't
// a PDF at all).
function report(error, src, got) {
  try {
    const start = got ? Array.from(got.head, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("") : null;
    fetch("/api/client-errors", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: location.pathname + location.search,
        message: `PDF viewer couldn't read ${src}: ${error?.name ?? "Error"}: ${error?.message ?? error}`,
        stack: error?.stack ?? null,
        component: `pdf-viewer ${got ? `${got.size} bytes, starting "${start}"` : "nothing fetched"}`,
      }),
    }).catch(() => {});
  } catch {
    // Never let the report stand in the way of the fallback.
  }
}

export default function PdfViewer({ src, name }) {
  const [doc, setDoc] = useState(null);
  const [sizes, setSizes] = useState([]); // each page's size at 100%
  const [status, setStatus] = useState("loading"); // loading | ready | password | wrong-password | broken
  const [zoom, setZoom] = useState("fit"); // "fit", or a scale
  const [turn, setTurn] = useState(0); // 0, 90, 180, 270
  const [width, setWidth] = useState(0);
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState(null); // the page number being typed
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState(null); // [{ page, n }]: n the match's place on its page, -1 when it can't be marked
  const [at, setAt] = useState(0);
  const [jump, setJump] = useState(0); // counts jumps to a match, so its page brings it into view
  const scroller = useRef(null);
  const root = useRef(null);
  const findBox = useRef(null);
  const bytes = useRef(null); // the file, kept for printing
  const answer = useRef(null); // PDF.js's callback for a password
  const [password, setPassword] = useState("");
  const texts = useRef(new Map()); // page → its words, for Find

  // The file: fetched once, its pages measured.
  useEffect(() => {
    let gone = false;
    let task = null;
    let got = null;
    setStatus("loading");
    setDoc(null);
    setSizes([]);
    setHits(null);
    texts.current = new Map();
    (async () => {
      try {
        const pdfjs = await loadEngine();
        const res = await fetch(src);
        if (!res.ok) throw new Error(`The file couldn't be fetched (${res.status}).`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (gone) return;
        // Copied: PDF.js takes the bytes themselves to its worker.
        got = { size: data.length, head: data.slice(0, 12) };
        bytes.current = new Blob([data], { type: "application/pdf" });
        task = pdfjs.getDocument({
          data,
          cMapUrl: `${ASSETS}cmaps/`,
          standardFontDataUrl: `${ASSETS}standard_fonts/`,
          wasmUrl: `${ASSETS}wasm/`,
          iccUrl: `${ASSETS}iccs/`,
          isEvalSupported: false,
        });
        task.onPassword = (update, reason) => {
          if (gone) return;
          answer.current = update;
          setStatus(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? "wrong-password" : "password");
        };
        const pdf = await task.promise;
        const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
        if (gone) return;
        setSizes(pages.map((p) => {
          const v = p.getViewport({ scale: 1 });
          return { w: v.width, h: v.height };
        }));
        setDoc(pdf);
        setPage(1);
        setStatus("ready");
      } catch (e) {
        if (gone) return;
        console.warn("PDF viewer:", e);
        report(e, src, got);
        setStatus("broken");
      }
    })();
    return () => {
      gone = true;
      answer.current = null;
      task?.destroy();
    };
  }, [src]);

  // The width the pages fit to.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    setWidth(el.clientWidth);
    return () => watch.disconnect();
  }, [status]);

  const turned = turn % 180 !== 0;
  const widest = useMemo(() => Math.max(1, ...sizes.map((s) => (turned ? s.h : s.w))), [sizes, turned]);
  const fit = width ? clampZoom((width - PAD * 2) / widest) : 1;
  const scale = zoom === "fit" ? fit : zoom;
  const tops = useMemo(() => topsOf(sizes, scale, turned), [sizes, scale, turned]);
  const tall = (tops.at(-1) ?? PAD) + (sizes.length ? (turned ? sizes.at(-1).w : sizes.at(-1).h) * scale : 0) + PAD;

  // A zoom or turn keeps the same place in view: the page at the top, and how
  // far down it, worked out from the old layout.
  const before = useRef({ scale, turn, tops });
  useLayoutEffect(() => {
    const el = scroller.current;
    const old = before.current;
    before.current = { scale, turn, tops };
    if (!el || !sizes.length || !old.tops.length || (old.scale === scale && old.turn === turn)) return;
    const i = pageAt(old.tops, el.scrollTop) - 1;
    const oldHeight = (old.turn % 180 ? sizes[i].w : sizes[i].h) * old.scale;
    const off = el.scrollTop - old.tops[i];
    const newHeight = (turned ? sizes[i].w : sizes[i].h) * scale;
    // In the margin above a page, the same pixels above it: margins don't zoom.
    el.scrollTop = Math.max(0, tops[i] + (off < 0 ? off : Math.min(1, off / oldHeight) * newHeight));
    el.scrollLeft *= scale / old.scale;
  }, [scale, turn, tops, sizes, turned]);

  // The page number follows the scrolling.
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
    setPage(bottom ? sizes.length : pageAt(tops, el.scrollTop + el.clientHeight / 3));
  }, [tops, sizes.length]);

  const goTo = useCallback((n) => {
    const el = scroller.current;
    const p = Math.min(sizes.length, Math.max(1, n));
    if (el) el.scrollTop = tops[p - 1] - GAP / 2;
    setPage(p);
  }, [sizes.length, tops]);

  const zoomBy = useCallback((dir) => {
    setZoom(() => {
      const steps = dir > 0 ? ZOOMS.filter((z) => z > scale + 0.005) : ZOOMS.filter((z) => z < scale - 0.005).reverse();
      return steps[0] ?? clampZoom(scale);
    });
  }, [scale]);

  // Ctrl (⌘) + the wheel zooms the pages, not the whole window.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    let spent = 0;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      // A trackpad's pinch sends many small steps; a step of zoom per 60.
      spent += e.deltaY;
      if (Math.abs(spent) < 60 && Math.abs(e.deltaY) < 50) return;
      zoomBy(spent < 0 ? 1 : -1);
      spent = 0;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy, status]);

  // Find: every page's words, searched as they are typed.
  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (!doc || !q) {
      setHits(null);
      return undefined;
    }
    let gone = false;
    const timer = setTimeout(async () => {
      const found = [];
      for (let p = 1; p <= doc.numPages; p += 1) {
        let words = texts.current.get(p);
        if (!words) {
          const content = await (await doc.getPage(p)).getTextContent(); // as the page's words layer has them
          words = content.items.filter((item) => item.str !== undefined).map((item) => ({ str: item.str.toLowerCase(), eol: item.hasEOL }));
          texts.current.set(p, words);
        }
        if (gone) return;
        let n = 0;
        for (const { str } of words) {
          for (let i = str.indexOf(q); i >= 0; i = str.indexOf(q, i + q.length)) found.push({ page: p, n: n++ });
        }
        // Words split across pieces of text (some files put each letter on
        // its own): found on the page, but not marked.
        if (!n) {
          const whole = words.map((w) => w.str + (w.eol ? " " : "")).join("").replace(/\s+/g, " ");
          for (let i = whole.indexOf(q); i >= 0; i = whole.indexOf(q, i + q.length)) found.push({ page: p, n: -1 });
        }
      }
      setHits(found);
      const first = found.findIndex((h) => h.page >= page);
      setAt(first < 0 ? 0 : first);
      if (found.length) setJump((j) => j + 1);
    }, 250);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // The page the search starts from is where the reader was when they typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, doc]);

  const hit = hits?.length ? hits[at] : null;
  // To the match's page; before the page's own effect, which then brings the
  // match itself into view when it's marked.
  useLayoutEffect(() => {
    if (hit && jump) goTo(hit.page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  const step = (dir) => {
    if (!hits?.length) return;
    setAt((a) => (a + dir + hits.length) % hits.length);
    setJump((j) => j + 1);
  };

  const openFind = () => {
    setFinding(true);
    requestAnimationFrame(() => findBox.current?.select());
  };
  const closeFind = () => {
    setFinding(false);
    setQuery("");
    scroller.current?.focus({ preventScroll: true });
  };

  // The file itself, printed through the browser's own print window.
  const print = () => {
    if (!bytes.current) return;
    const url = URL.createObjectURL(bytes.current);
    const frame = document.createElement("iframe");
    frame.title = name ?? "PDF";
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    frame.src = url;
    frame.onload = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch {
        window.open(url, "_blank", "noopener");
      }
    };
    document.body.append(frame);
    // Left a while: the print window reads it until it's closed.
    setTimeout(() => {
      frame.remove();
      URL.revokeObjectURL(url);
    }, 10 * 60_000);
  };

  // Anywhere in the file's window (its Close button too, where it opens).
  const keys = useRef(null);
  keys.current = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f" && status === "ready") {
      e.preventDefault();
      openFind();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "p" && status === "ready") {
      e.preventDefault();
      print();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+" || e.key === "-")) {
      e.preventDefault();
      zoomBy(e.key === "-" ? -1 : 1);
    }
  };
  useEffect(() => {
    const onKey = (e) => {
      const area = root.current?.closest("[role=dialog]") ?? root.current;
      if (area?.contains(e.target)) keys.current(e);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Ready: the keyboard scrolls the pages (arrows, Page Down, Space).
  useEffect(() => {
    if (status !== "ready") return;
    const active = document.activeElement;
    if (!active || !/^(INPUT|TEXTAREA)$/.test(active.tagName)) scroller.current?.focus({ preventScroll: true });
  }, [status]);

  const sendPassword = (e) => {
    e.preventDefault();
    if (!answer.current || !password) return;
    answer.current(password);
    setPassword("");
    setStatus("loading");
  };

  return (
    <div ref={root} className="flex size-full flex-col bg-muted/40" data-pdf-viewer={status}>
      {/* On a phone the bar keeps to one row: Turn, a desk's need, is left off.
          None for a file that couldn't be opened: nothing in it to work. */}
      <div hidden={status === "broken"} className="flex flex-wrap [&[hidden]]:hidden items-center gap-1 border-b border-[var(--panel-border)] bg-background/80 px-2 py-1.5 text-sm" role="toolbar" aria-label="PDF">
        <form className="flex items-center gap-1.5" onSubmit={(e) => {
          e.preventDefault();
          const n = Number(typed);
          if (Number.isInteger(n)) goTo(n);
          setTyped(null);
        }}>
          <span className="sr-only">Page</span>
          <input value={typed ?? (status === "ready" ? page : "")} disabled={status !== "ready"} inputMode="numeric" aria-label="Page number"
            onFocus={(e) => {
              setTyped((t) => t ?? String(page));
              requestAnimationFrame(() => e.target.select());
            }}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
            onBlur={() => setTyped(null)}
            className="h-8 w-11 rounded-md border border-input bg-background/60 px-1 text-center tabular-nums focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-50"
            data-pdf-page-input />
          <span className="whitespace-nowrap text-muted-foreground tabular-nums" data-pdf-pages>of {sizes.length || "–"}</span>
        </form>
        <span className="mx-1 h-5 w-px bg-[var(--panel-border)] max-sm:hidden" aria-hidden />
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Zoom out" title="Zoom out" disabled={status !== "ready" || scale <= ZOOMS[0]} onClick={() => zoomBy(-1)} data-pdf-zoom-out><Minus /></Button>
        <span className="w-12 text-center tabular-nums max-sm:w-10 text-muted-foreground" aria-live="polite" data-pdf-zoom>{Math.round(scale * 100)}%</span>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Zoom in" title="Zoom in" disabled={status !== "ready" || scale >= ZOOMS.at(-1)} onClick={() => zoomBy(1)} data-pdf-zoom-in><Plus /></Button>
        <Button type="button" variant="ghost" size="icon" className={cn("size-8", zoom === "fit" && "bg-secondary text-foreground")} aria-label="Fit to width" title="Fit to width" aria-pressed={zoom === "fit"}
          disabled={status !== "ready"} onClick={() => setZoom("fit")} data-pdf-fit><MoveHorizontal /></Button>
        <Button type="button" variant="ghost" size="icon" className="size-8 max-sm:hidden" aria-label="Turn the pages" title="Turn the pages" disabled={status !== "ready"} onClick={() => setTurn((t) => (t + 90) % 360)} data-pdf-turn><RotateCw /></Button>
        <span className="ml-auto" />
        {finding ? (
          <div className="flex items-center gap-1" data-pdf-find>
            <input ref={findBox} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find in the file" placeholder="Find in the file"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  step(e.shiftKey ? -1 : 1);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  closeFind();
                }
              }}
              className="h-8 w-44 rounded-md border border-input bg-background/60 px-2 focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 max-sm:w-32" />
            <span className="min-w-16 whitespace-nowrap text-center text-xs tabular-nums text-muted-foreground" aria-live="polite" data-pdf-found>
              {hits === null ? "" : hits.length ? `${at + 1} of ${hits.length}` : "Not found"}
            </span>
            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Previous match" title="Previous (Shift+Enter)" disabled={!hits?.length} onClick={() => step(-1)}><ChevronUp /></Button>
            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Next match" title="Next (Enter)" disabled={!hits?.length} onClick={() => step(1)} data-pdf-find-next><ChevronDown /></Button>
            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Stop finding" title="Close (Esc)" onClick={closeFind}><X /></Button>
          </div>
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Find in the file" title="Find (Ctrl+F)" disabled={status !== "ready"} onClick={openFind} data-pdf-find-open><Search /></Button>
        )}
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Print" title="Print" disabled={status !== "ready"} onClick={print} data-pdf-print><Printer /></Button>
      </div>

      <div className="relative min-h-0 flex-1">
        {status === "ready" ? (
          <div ref={scroller} onScroll={onScroll} tabIndex={0} className="absolute inset-0 overflow-auto outline-none" data-pdf-scroller>
            <div className="relative mx-auto" style={{ height: tall, width: Math.max(width, widest * scale + PAD * 2) }}>
              {sizes.map((s, i) => (
                <PdfPage key={i} doc={doc} number={i + 1} scale={scale} turn={turn} top={tops[i]}
                  width={(turned ? s.h : s.w) * scale} height={(turned ? s.w : s.h) * scale}
                  query={query.trim().toLowerCase()} current={hit?.page === i + 1 ? hit.n : null} jump={hit?.page === i + 1 ? jump : 0} scroller={scroller} />
              ))}
            </div>
          </div>
        ) : status === "loading" ? (
          <div className="flex size-full items-center justify-center" data-pdf-loading>
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Opening the file" />
          </div>
        ) : status === "password" || status === "wrong-password" ? (
          <form onSubmit={sendPassword} className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm" data-pdf-password>
            <Lock className="size-8 text-muted-foreground" aria-hidden />
            <p className="text-muted-foreground">{status === "wrong-password" ? "That password isn't right. Try again." : "This file is locked with a password."}</p>
            <div className="flex gap-2">
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="The file's password" autoFocus
                className="h-9 w-56 rounded-md border border-input bg-background/60 px-3 focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30" />
              <Button type="submit" disabled={!password}>Open</Button>
            </div>
          </form>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground" data-pdf-broken>
            <FileWarning className="size-10 opacity-50" aria-hidden />
            <p className="font-medium text-foreground">The file could not be opened.</p>
            <p>It may be damaged, or not a PDF. Download it to try it on your computer.</p>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One page: a white sheet of the page's size, its picture and words drawn
 * when it comes near the view and let go when it's far, so a long file
 * doesn't hold every page's picture at once.
 */
function PdfPage({ doc, number, scale, turn, top, width, height, query, current, jump, scroller }) {
  const box = useRef(null);
  const picture = useRef(null);
  const words = useRef(null);
  const layer = useRef(null); // the drawn TextLayer
  const [near, setNear] = useState(false);
  const [drawn, setDrawn] = useState(0);
  const shown = useRef(false); // drawn at least once since it came near
  const jumped = useRef(0);

  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { root: scroller.current, rootMargin: "100% 0px" });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [scroller]);

  useEffect(() => {
    if (!near) {
      picture.current?.replaceChildren();
      words.current?.replaceChildren();
      layer.current = null;
      shown.current = false;
      return undefined;
    }
    let gone = false;
    let task = null;
    let text = null;
    const timer = setTimeout(async () => {
      try {
        const pdfjs = await loadEngine();
        const pdfPage = await doc.getPage(number);
        if (gone) return;
        const viewport = pdfPage.getViewport({ scale, rotation: (pdfPage.rotate + turn) % 360 });
        const sharp = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
        // Drawn aside and swapped in, so a zoom never blanks the page: the
        // old picture is stretched until the new one is ready.
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width * sharp));
        canvas.height = Math.max(1, Math.floor(viewport.height * sharp));
        canvas.className = "block size-full";
        canvas.setAttribute("aria-hidden", "true");
        task = pdfPage.render({ canvas, viewport, transform: sharp !== 1 ? [sharp, 0, 0, sharp, 0, 0] : undefined });
        await task.promise;
        if (gone) return;
        picture.current.replaceChildren(canvas);
        const div = document.createElement("div");
        div.className = "textLayer";
        text = new pdfjs.TextLayer({ textContentSource: pdfPage.streamTextContent({ includeMarkedContent: true }), container: div, viewport });
        await text.render();
        if (gone) return;
        words.current.replaceChildren(div);
        layer.current = text;
        shown.current = true;
        setDrawn((d) => d + 1);
      } catch (e) {
        if (!gone && e?.name !== "RenderingCancelledException" && e?.name !== "AbortException") console.warn(`PDF viewer, page ${number}:`, e);
      }
    }, shown.current ? REDRAW_MS : 0);
    return () => {
      gone = true;
      clearTimeout(timer);
      task?.cancel();
      text?.cancel();
    };
  }, [near, doc, number, scale, turn]);

  // The words found, marked on the page; the current one brought into view.
  useEffect(() => {
    const text = layer.current;
    if (!text) return;
    let n = 0;
    let mine = null;
    text.textDivs.forEach((div, i) => {
      const str = text.textContentItemsStr[i] ?? "";
      if (div.dataset.marked) {
        div.textContent = str;
        delete div.dataset.marked;
      }
      if (!query) return;
      const lower = str.toLowerCase();
      let found = lower.indexOf(query);
      if (found < 0) return;
      const parts = [];
      let from = 0;
      while (found >= 0) {
        parts.push(str.slice(from, found));
        const mark = document.createElement("mark");
        mark.textContent = str.slice(found, found + query.length);
        if (n === current) {
          mark.dataset.pdfCurrent = "";
          mine = mark;
        }
        n += 1;
        parts.push(mark);
        from = found + query.length;
        found = lower.indexOf(query, from);
      }
      parts.push(str.slice(from));
      div.replaceChildren(...parts);
      div.dataset.marked = "1";
    });
    const el = scroller.current;
    if (mine && el && jump && jumped.current !== jump) {
      jumped.current = jump;
      const at = mine.getBoundingClientRect();
      const view = el.getBoundingClientRect();
      el.scrollTop += at.top - view.top - el.clientHeight / 2;
      el.scrollLeft += Math.min(0, at.left - view.left - 24) + Math.max(0, at.right - view.right + 24);
    }
  }, [drawn, query, current, jump, scroller]);

  return (
    <div ref={box} className="absolute left-1/2 -translate-x-1/2 overflow-hidden bg-white shadow-[0_1px_4px_rgb(0_0_0/0.18)]"
      style={{ top, width, height, "--scale-factor": scale }} data-pdf-page={number} aria-label={`Page ${number}`} role="region">
      <div ref={picture} className="absolute inset-0" />
      <div ref={words} className="absolute inset-0" />
    </div>
  );
}
