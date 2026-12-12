"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, GraduationCap, GripVertical, Pencil, Play, Search, Trash2, X } from "lucide-react";
import Link from "@/components/shared/intent-link";
import ConfirmDialog from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { reach } from "@/lib/reach";
import { deleteTrainingVideo, reorderTrainingVideos, setTrainingVideoShown } from "@/features/training/actions";
import TrainingVideoForm from "@/features/training/components/training-video-form";
import { clockOf } from "@/features/training/format";

const WHO = { client: "Clients", manager: "Managers", agent: "Agents" };
const ICON = "size-8";

// The order as [{ id, category }], and the categories in it (each where its first video is).
const categoriesOf = (order) => [...new Set(order.map((o) => o.category))];
const grouped = (order) => categoriesOf(order).flatMap((c) => order.filter((o) => o.category === c));
const orderOf = (videos) => grouped(videos.map((v) => ({ id: v.id, category: v.category })));
const sameOrder = (a, b) => a.length === b.length && a.every((o, i) => o.id === b[i].id && o.category === b[i].category);

/** `order` with video `id` moved to just before `beforeId` (null: the end of `category`), now in `category`. */
function moveTo(order, id, category, beforeId) {
  const rest = order.filter((o) => o.id !== id);
  let at = beforeId != null ? rest.findIndex((o) => o.id === beforeId) : -1;
  if (at < 0) {
    at = rest.length;
    for (let i = rest.length - 1; i >= 0; i--) if (rest[i].category === category) { at = i + 1; break; }
  }
  rest.splice(at, 0, { id, category });
  return rest;
}

/** `order` with a whole category moved one place earlier (-1) or later (+1) among the categories. */
function moveCategory(order, category, step) {
  const cats = categoriesOf(order);
  const i = cats.indexOf(category);
  const j = i + step;
  if (i < 0 || j < 0 || j >= cats.length) return order;
  [cats[i], cats[j]] = [cats[j], cats[i]];
  return cats.flatMap((c) => order.filter((o) => o.category === c));
}

/** A video's tile: its thumbnail (or a plain one), length, title and summary; an administrator's handle and tools. */
function VideoCard({ v, admin, arranging, dragging, categories, onRemove, onToggleShown, onHandleDown, onHandleKey }) {
  return (
    <Card data-training-video={v.id} data-published={v.published ? "yes" : "no"}
      className={cn("group relative flex flex-col overflow-hidden transition-[opacity,box-shadow]",
        dragging && "opacity-40 ring-2 ring-primary ring-offset-2 ring-offset-background",
        !v.published && "border-dashed")}>
      <Link href={`/training/${v.id}`} className="relative block aspect-video overflow-hidden bg-muted" aria-label={`Watch ${v.title}`} draggable={false}>
        {v.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={v.thumbnail} alt="" draggable={false} loading="lazy"
            className={cn("size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]", !v.published && "opacity-60 grayscale")} />
        ) : (
          <div className="flex size-full items-center justify-center bg-gradient-to-br from-[var(--neon-cyan)]/25 via-transparent to-[var(--neon-violet)]/25">
            <GraduationCap className="size-10 text-primary/70" aria-hidden />
          </div>
        )}
        <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/20">
          <span className="flex size-12 items-center justify-center rounded-full bg-white/90 text-slate-900 opacity-0 shadow-lg transition-opacity group-hover:opacity-100">
            <Play className="ml-0.5 size-5 fill-current" aria-hidden />
          </span>
        </span>
        {v.seconds ? (
          <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white" data-training-length>
            {clockOf(v.seconds)}
          </span>
        ) : null}
        {!v.published ? (
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold text-white" data-training-hidden-badge>
            <EyeOff className="size-3" aria-hidden /> Hidden
          </span>
        ) : null}
      </Link>
      {admin && arranging ? (
        <button type="button" onPointerDown={(e) => onHandleDown(e, v)} onKeyDown={(e) => onHandleKey(e, v)}
          aria-label={`Move ${v.title}. Drag, or use the arrow keys.`} title="Drag to move (or focus it and use the arrow keys)"
          aria-roledescription="sortable" data-training-handle={v.id}
          className="absolute right-2 top-2 flex size-8 cursor-grab touch-none items-center justify-center rounded-md bg-black/60 text-white shadow outline-none backdrop-blur-sm transition-colors hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing">
          <GripVertical className="size-4" aria-hidden />
        </button>
      ) : null}
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <Link href={`/training/${v.id}`} className="font-semibold leading-snug hover:text-primary" draggable={false}>{v.title}</Link>
        {v.summary ? <p className="line-clamp-2 text-sm text-muted-foreground">{v.summary}</p> : null}
        {admin ? (
          <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
            {v.audiences.map((a) => (
              <span key={a} className="rounded-full border border-[var(--panel-border)] px-2 py-0.5 text-[11px] text-muted-foreground">{WHO[a] ?? a}</span>
            ))}
            <span className="ml-auto flex gap-0.5">
              <TrainingVideoForm video={v} categories={categories} compact />
              <Button type="button" size="icon" variant="ghost" className={ICON} onClick={() => onToggleShown(v)}
                aria-label={v.published ? `Hide ${v.title}` : `Show ${v.title}`} title={v.published ? "Hide it (only administrators see it)" : "Show it to the people it's for"}
                data-training-toggle={v.id}>
                {v.published ? <EyeOff /> : <Eye />}
              </Button>
              <Button type="button" size="icon" variant="ghost" className={cn(ICON, "text-destructive")} onClick={() => onRemove(v)}
                aria-label={`Remove ${v.title}`} title="Remove" data-training-remove={v.id}>
                <Trash2 />
              </Button>
            </span>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/** A category's heading; an administrator's tools to move the whole category or rename it. */
function GroupHeading({ category, count, admin, arranging, first, last, onMove, onRename }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(category);
  const cancel = () => { setRenaming(false); setName(category); };
  const save = () => {
    const next = name.trim().slice(0, 60);
    setRenaming(false);
    if (next && next !== category) onRename(category, next);
    setName(category);
  };

  if (renaming) {
    return (
      <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus aria-label={`New name for ${category}`}
          className="h-8 max-w-xs" onKeyDown={(e) => e.key === "Escape" && cancel()} data-training-rename-input />
        <Button type="submit" size="icon" variant="ghost" className={ICON} aria-label="Save the name"><Check /></Button>
        <Button type="button" size="icon" variant="ghost" className={ICON} aria-label="Keep the name" onClick={cancel}><X /></Button>
      </form>
    );
  }
  return (
    <div className="flex min-h-8 items-center gap-1">
      <h2 className="eyebrow text-muted-foreground">{category} <span className="tabular-nums">· {count}</span></h2>
      {admin && arranging ? (
        <span className="ml-1 flex gap-0.5">
          <Button type="button" size="icon" variant="ghost" className={ICON} disabled={first} onClick={() => onMove(category, -1)}
            aria-label={`Move ${category} up`} title="Move the category up" data-training-cat-up={category}><ArrowUp /></Button>
          <Button type="button" size="icon" variant="ghost" className={ICON} disabled={last} onClick={() => onMove(category, 1)}
            aria-label={`Move ${category} down`} title="Move the category down" data-training-cat-down={category}><ArrowDown /></Button>
          <Button type="button" size="icon" variant="ghost" className={ICON} onClick={() => { setName(category); setRenaming(true); }}
            aria-label={`Rename ${category}`} title="Rename the category (every video in it)" data-training-cat-rename={category}><Pencil /></Button>
        </span>
      ) : null}
    </div>
  );
}

/**
 * Training (Sean, Dec 2026): the how-to videos by category, searched by title, category or summary, or one category
 * at a time. An administrator adds, changes, hides and removes them here, and drags them into order (into another
 * category, too); the categories move up and down and are renamed from their headings.
 */
export default function TrainingLibrary({ videos, admin = false }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [pending, start] = useTransition();
  // The order on screen: the server's, or one just arranged (until the server has it).
  const serverOrder = useMemo(() => orderOf(videos), [videos]);
  const [order, setOrder] = useState(serverOrder);
  const [seen, setSeen] = useState(serverOrder);
  const saving = useRef(0);
  if (seen !== serverOrder) {
    setSeen(serverOrder);
    if (!saving.current) setOrder(serverOrder);
  }
  const [drag, setDrag] = useState(null); // { id, title, thumbnail, x, y, from, groups, live }
  const dragRef = useRef(null);
  const [said, setSaid] = useState("");

  const byId = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);
  const ordered = order.filter((o) => byId.has(o.id)).map((o) => ({ ...byId.get(o.id), category: o.category }));
  // A video the server has that the order doesn't yet (just added): at the end.
  for (const v of videos) if (!order.some((o) => o.id === v.id)) ordered.push(v);
  const categories = categoriesOf(ordered);

  const q = query.trim().toLowerCase();
  const filtering = Boolean(q || category);
  const arranging = admin && !filtering;
  const shown = ordered.filter((v) => (!category || v.category === category)
    && (!q || [v.title, v.category, v.summary].some((t) => t?.toLowerCase().includes(q))));
  // While dragging, a category emptied by the drag keeps its place to drop back into.
  const groupNames = drag ? drag.groups : categories;
  const groups = groupNames.map((c) => [c, shown.filter((v) => v.category === c)]).filter(([, list]) => list.length || drag);

  /** Keep a new order: on screen at once, then saved; put back as it was if it can't be. */
  const commit = async (next, message, before = order) => {
    if (sameOrder(next, before)) return;
    setOrder(next);
    saving.current += 1;
    const result = await reach(() => reorderTrainingVideos(next));
    saving.current -= 1;
    if (result.ok) {
      if (message) setSaid(message);
      router.refresh();
    } else {
      setOrder(before);
      toast.error(result.error);
    }
  };

  // Dragging by the handle: the video moves among the others as the pointer goes over them (mouse, pen or touch).
  const onHandleDown = (e, v) => {
    if (e.button !== 0 || saving.current) return;
    e.preventDefault();
    const d = { id: v.id, title: v.title, thumbnail: v.thumbnail, x: e.clientX, y: e.clientY, from: order, groups: categories, live: order };
    dragRef.current = d;
    setDrag(d);
  };
  const dragging = Boolean(drag);
  useEffect(() => {
    if (!dragging) return undefined;
    const move = (e) => {
      const d = dragRef.current;
      if (!d) return;
      e.preventDefault();
      const over = document.elementFromPoint(e.clientX, e.clientY);
      const card = over?.closest("[data-training-video]");
      const group = over?.closest("[data-training-group]");
      let next = d.live;
      const mine = d.live.find((o) => o.id === d.id);
      if (card) {
        const targetId = Number(card.getAttribute("data-training-video"));
        const target = d.live.find((o) => o.id === targetId);
        if (target && targetId !== d.id) {
          const ids = d.live.map((o) => o.id);
          const from = ids.indexOf(d.id), to = ids.indexOf(targetId);
          // Later in the same category: it takes the place after that one; otherwise the place before it.
          if (mine.category === target.category && from < to) {
            const after = d.live[to + 1];
            next = moveTo(d.live, d.id, target.category, after?.category === target.category ? after.id : null);
          } else next = moveTo(d.live, d.id, target.category, targetId);
        }
      } else if (group) {
        const cat = group.getAttribute("data-training-group");
        if (mine.category !== cat) next = moveTo(d.live, d.id, cat, null);
      }
      const nd = { ...d, x: e.clientX, y: e.clientY, live: next };
      dragRef.current = nd;
      setDrag(nd);
      if (next !== d.live) setOrder(next);
      // Near the top or bottom of the window: scroll.
      if (e.clientY < 70) window.scrollBy(0, -14);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
    };
    const end = (e) => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d) return;
      if (e.type !== "pointerup") { setOrder(d.from); return; }
      const now = d.live.find((o) => o.id === d.id)?.category;
      const moved = d.from.find((o) => o.id === d.id)?.category !== now ? ` to ${now}` : "";
      commit(d.live, `${d.title} moved${moved}.`, d.from);
    };
    const esc = (e) => e.key === "Escape" && end(e);
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", esc);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", esc);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  // The keyboard: arrows move a video one place (into the next category at an end); Home and End, to its category's ends.
  const onHandleKey = (e, v) => {
    if (!["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    if (saving.current) return;
    const i = order.findIndex((o) => o.id === v.id);
    const mine = order[i];
    let next;
    if (e.key === "Home" || e.key === "End") {
      const others = order.filter((o) => o.category === mine.category && o.id !== v.id);
      next = moveTo(order, v.id, mine.category, e.key === "Home" ? others[0]?.id ?? null : null);
    } else {
      const earlier = e.key === "ArrowUp" || e.key === "ArrowLeft";
      const nb = order[earlier ? i - 1 : i + 1];
      if (nb?.category === mine.category) {
        const after = order[i + 2];
        next = moveTo(order, v.id, mine.category, earlier ? nb.id : after?.category === mine.category ? after.id : null);
      } else {
        // At its category's end: into the neighbouring category.
        const cats = categoriesOf(order);
        const c = cats[cats.indexOf(mine.category) + (earlier ? -1 : 1)];
        if (!c) return;
        next = moveTo(order, v.id, c, earlier ? null : order.find((o) => o.category === c)?.id ?? null);
      }
    }
    const cat = next.find((o) => o.id === v.id).category;
    const inCat = next.filter((o) => o.category === cat);
    commit(next, `${v.title}: ${inCat.findIndex((o) => o.id === v.id) + 1} of ${inCat.length} in ${cat}.`);
    requestAnimationFrame(() => document.querySelector(`[data-training-handle="${v.id}"]`)?.focus());
  };

  const remove = () => start(async () => {
    const f = new FormData();
    f.set("id", String(removing.id));
    const result = await reach(() => deleteTrainingVideo(f));
    if (result.ok) {
      toast.success("Video removed from Training");
      setRemoving(null);
      router.refresh();
    } else toast.error(result.error);
  });

  const toggleShown = async (v) => {
    const result = await reach(() => setTrainingVideoShown(v.id, !v.published));
    if (result.ok) {
      toast.success(v.published ? `${v.title} is hidden: only administrators see it` : `${v.title} is shown to ${v.audiences.map((a) => WHO[a]?.toLowerCase() ?? a).join(", ")}`);
      router.refresh();
    } else toast.error(result.error);
  };

  const rename = (from, to) => {
    if (categories.includes(to) && !window.confirm(`${to} is already a category. Put the videos in ${from} into it?`)) return;
    const next = order.map((o) => (o.category === from ? { ...o, category: to } : o));
    // Merged into one already there: they follow its own.
    commit(categoriesOf(next).flatMap((c) => next.filter((o) => o.category === c)), `${from} renamed to ${to}.`);
    if (category === from) setCategory(to);
  };

  return (
    <div className="space-y-5" data-training-library>
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative min-w-60 flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the videos" aria-label="Search the videos" className="pl-9" data-training-search />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
          {[null, ...categories].map((c) => (
            <button key={c ?? "all"} type="button" onClick={() => setCategory(c)} aria-pressed={category === c} data-training-category-filter={c ?? "all"}
              className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                category === c ? "border-primary bg-primary/10 text-primary" : "border-[var(--panel-border)] text-muted-foreground hover:text-foreground")}>
              {c ?? "All"}
            </button>
          ))}
        </div>
        {admin ? <span className="ml-auto"><TrainingVideoForm categories={categories} /></span> : null}
      </div>
      {admin && videos.length > 1 ? (
        <p className="-mt-2 text-xs text-muted-foreground" data-training-arrange-hint>
          {arranging
            ? <>Drag a video by its <GripVertical className="inline size-3.5 align-[-2px]" aria-hidden /> handle to put it in order, or into another category; the arrows by a category move the whole category. Everyone sees this order.</>
            : <>Clear the search and choose All to drag videos into order.</>}
        </p>
      ) : null}

      {groups.length ? groups.map(([c, list], gi) => (
        <section key={c} className="space-y-3" data-training-group={c}>
          <GroupHeading key={c} category={c} count={list.length} admin={admin} arranging={arranging && !drag} first={gi === 0} last={gi === groups.length - 1}
            onMove={(cat, step) => commit(moveCategory(order, cat, step), `${cat} moved ${step < 0 ? "up" : "down"}.`)} onRename={rename} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {list.map((v) => (
              <VideoCard key={v.id} v={v} admin={admin} arranging={arranging} dragging={drag?.id === v.id} categories={categories}
                onRemove={setRemoving} onToggleShown={toggleShown} onHandleDown={onHandleDown} onHandleKey={onHandleKey} />
            ))}
            {drag && !list.length ? (
              <div className="col-span-full flex min-h-28 items-center justify-center rounded-xl border-2 border-dashed border-primary/40 text-sm text-muted-foreground">
                Drop here to put it in {c}
              </div>
            ) : null}
          </div>
        </section>
      )) : (
        <Card className="flex flex-col items-center gap-2 p-10 text-center" data-training-empty>
          <GraduationCap className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">{videos.length ? "No videos match that." : "No training videos yet."}</p>
          <p className="text-sm text-muted-foreground">
            {videos.length ? "Try other words, or All categories." : admin ? "Add the first one with Add video." : "Check back soon: how-to videos for Lighthouse will be here."}
          </p>
        </Card>
      )}

      {drag ? (
        <div className="pointer-events-none fixed z-50 flex w-56 items-center gap-2 rounded-lg border border-primary/50 bg-popover p-1.5 pr-3 shadow-2xl"
          style={{ left: drag.x + 14, top: drag.y + 14 }} aria-hidden data-training-drag-ghost>
          {drag.thumbnail
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={drag.thumbnail} alt="" className="aspect-video w-16 rounded object-cover" />
            : <span className="flex aspect-video w-16 items-center justify-center rounded bg-muted"><GraduationCap className="size-4" /></span>}
          <span className="line-clamp-2 text-xs font-medium">{drag.title}</span>
        </div>
      ) : null}
      <p className="sr-only" aria-live="polite" data-training-said>{said}</p>

      <ConfirmDialog open={Boolean(removing)} onOpenChange={(o) => !o && setRemoving(null)} pending={pending} onConfirm={remove}
        title="Remove this video?" confirm="Remove"
        description={removing ? `"${removing.title}" and its files come off Training for everyone. This can't be undone.` : null} />
    </div>
  );
}
