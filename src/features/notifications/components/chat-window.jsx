"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Check, CheckCheck, Eraser, Loader2, MessageSquare, Plus, Search, Users } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import NotificationThread from "@/features/notifications/components/notification-thread";
import GroupThread from "@/features/notifications/components/group-thread";
import PeopleSide, { onSide } from "@/features/notifications/components/people-side";
import { chatConversations, chatWith, clearChat, createChatGroup, markAllChatRead } from "@/features/notifications/chat-actions";
import { NOTIFICATIONS_CHANGED, announceNotificationsChanged } from "@/features/notifications/active-chat";
import { ONLINE_MS, useLive, useSeen } from "@/features/notifications/live";
import { initialsOf, timeAgo } from "@/lib/format";
import { reach } from "@/lib/reach";
import { cn } from "@/lib/utils";

const when = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
};

// Online: on Lighthouse in the last few minutes (live.js useSeen; Dec 2026).
const isOnline = (at) => Boolean(at) && Date.now() - new Date(at).getTime() < ONLINE_MS;

function Avatar({ name, group = false, online = false, className }) {
  return (
    <span className={cn("relative flex size-9 shrink-0 items-center justify-center border border-primary/30 bg-primary/10 text-[0.7rem] font-bold text-primary",
      group ? "rounded-lg" : "rounded-full", className)}>
      {group ? <Users className="size-4" /> : initialsOf(name)}
      {online ? (
        <span data-online title="Online" className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-background" />
      ) : null}
    </span>
  );
}

// The window grows with the conversation, up to min(88svh, 52rem), then the messages scroll (Dec 2026). Written out
// whole, for Tailwind to find.
const THREAD_HEIGHT = "min-h-48 max-h-[calc(min(88svh,52rem)-12rem)] overflow-y-auto px-1 py-4 sm:px-3";
const GROUP_HEIGHT = "min-h-48 max-h-[calc(min(88svh,52rem)-10rem)]";

/**
 * The chat window (Dec 2026): every conversation, from any page, in one large window opened from the button at the
 * bottom right. Conversations and group chats on the left (the latest first, unread counts), the one picked on the
 * right. Administrators and account managers start a conversation (New chat) or a group (New group) with the people
 * they may message. Names only: no roles shown (Dec 2026).
 */
export default function ChatWindow({ open, onOpenChange }) {
  const [list, setList] = useState(null); // { conversations, groups, people, starts }
  const [picked, setPicked] = useState(null); // { kind: "dm" | "group", id }
  const [chat, setChat] = useState(null); // a direct conversation: { person, messages, anchor, anchorUnread }
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState("list"); // list | new | group
  const [find, setFind] = useState("");
  const [groupName, setGroupName] = useState("");
  const [members, setMembers] = useState([]);
  const [creating, setCreating] = useState(false);
  // Signature's people or a client's (Sean, Dec 2026): Signature's to start with.
  const [side, setSide] = useState("staff");

  const load = useCallback(async () => {
    const r = await reach(() => chatConversations());
    if (r?.ok) setList(r.data);
  }, []);

  // The list on opening, and kept fresh while open: when the live feed says a message came (direct or in a group) or
  // something was read, and when something is read here (live.js; no asking every few seconds).
  useEffect(() => {
    if (!open) return undefined;
    load();
    window.addEventListener(NOTIFICATIONS_CHANGED, load);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, load);
  }, [open, load]);
  useLive(["notification", "group", "read", "reconnected"], (event, p) => {
    if (!open) return;
    if (event === "notification" && p.kind !== "message") return;
    load();
  });

  const reset = () => { setMode("list"); setFind(""); setGroupName(""); setMembers([]); setSide("staff"); };

  const pickPerson = useCallback(async (id) => {
    setPicked({ kind: "dm", id });
    reset();
    setChat(null);
    setLoading(true);
    const r = await reach(() => chatWith(id));
    setLoading(false);
    if (r?.ok) setChat(r.data);
    else toast.error(r?.error ?? "That conversation couldn't be opened.");
  }, []);
  const pickGroup = (id) => {
    setPicked({ kind: "group", id });
    setChat(null);
    reset();
  };

  // Closed: back to the list next time.
  useEffect(() => {
    if (!open) { setPicked(null); setChat(null); reset(); }
  }, [open]);

  // Everything read at once (Jen, Dec 2026: "how to mark 'read'").
  const [marking, setMarking] = useState(false);
  const markAllRead = async () => {
    setMarking(true);
    const r = await reach(() => markAllChatRead());
    setMarking(false);
    if (!r?.ok) { toast.error(r?.error ?? "Couldn't mark them read."); return; }
    await load();
    announceNotificationsChanged();
    toast.success("All caught up");
  };
  // A conversation cleared from my own chat (Jen, Dec 2026: "delete messages"); the other person keeps theirs.
  const clearConversation = async () => {
    if (!chat || !window.confirm(`Clear your conversation with ${chat.person.name}? It's cleared from your chat only: ${chat.person.name.split(" ")[0]} keeps theirs.`)) return;
    const r = await reach(() => clearChat({ person: chat.person.id }));
    if (!r?.ok) { toast.error(r?.error ?? "The chat couldn't be cleared."); return; }
    setPicked(null);
    setChat(null);
    await load();
    announceNotificationsChanged();
    toast.success("Cleared from your chat");
  };

  const createGroup = async () => {
    setCreating(true);
    const f = new FormData();
    f.set("name", groupName);
    members.forEach((id) => f.append("member", String(id)));
    const r = await reach(() => createChatGroup(f));
    setCreating(false);
    if (!r?.ok) { toast.error(r?.error ?? "The group couldn't be made."); return; }
    await load();
    pickGroup(r.data.id);
  };

  // Conversations and groups together, the latest first.
  const q = find.trim().toLowerCase();
  const items = useMemo(() => {
    const dms = (list?.conversations ?? []).map((c) => ({
      key: `dm-${c.person.id}`, kind: "dm", id: c.person.id, name: c.person.name, unread: c.unread,
      at: c.last?.created_at, preview: `${c.last?.mine ? "You: " : ""}${c.last?.body || "Sent an attachment"}`,
    }));
    const groups = (list?.groups ?? []).map((g) => ({
      key: `group-${g.group.id}`, kind: "group", id: g.group.id, name: g.group.name, unread: g.unread,
      at: g.last?.created_at ?? g.created_at,
      preview: g.last ? `${g.last.mine ? "You" : g.last.sender ?? "Someone"}: ${g.last.body}` : `${g.group.members} people`,
    }));
    return [...groups, ...dms]
      .filter((x) => !q || x.name.toLowerCase().includes(q))
      .sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  }, [list, q]);
  const people = useMemo(() => {
    const talked = new Set((list?.conversations ?? []).map((c) => c.person.id));
    return (list?.people ?? [])
      .filter((p) => onSide(p, side) && (!q || p.name.toLowerCase().includes(q) || (p.company ?? "").toLowerCase().includes(q)))
      .sort((a, b) => (mode === "new" ? Number(talked.has(b.id)) - Number(talked.has(a.id)) : 0) || a.name.localeCompare(b.name));
  }, [list, q, mode, side]);

  // When each person was last on: the ones listed, and the one talked to.
  const seen = useSeen([...(list?.people ?? []).map((p) => p.id), ...(list?.conversations ?? []).map((c) => c.person.id), chat?.person?.id], open);
  const lastOn = (id) => (seen[id] ? timeAgo(seen[id]) : null);

  const anyUnread = (list?.conversations ?? []).some((c) => c.unread > 0) || (list?.groups ?? []).some((g) => g.unread > 0);

  const toggle = (id) => setMembers((ms) => (ms.includes(id) ? ms.filter((x) => x !== id) : [...ms, id]));
  // Everyone shown at once (Sean, Dec 2026: "select all"): the side picked and what's typed in Find, so a client is
  // still only ever picked from Clients.
  const allShown = people.length > 0 && people.every((p) => members.includes(p.id));
  const toggleAll = () => {
    const ids = people.map((p) => p.id);
    setMembers((ms) => (allShown ? ms.filter((x) => !ids.includes(x)) : [...ms, ...ids.filter((x) => !ms.includes(x))]));
  };
  const nameOf = (id) => list?.people?.find((p) => p.id === id)?.name ?? "";
  const isClient = (id) => Boolean(list?.people?.find((p) => p.id === id)?.client);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The × a header button among the others: as big, and on their line (Sean, Dec 2026: "X is not in line"). */}
      <DialogContent data-chat-window closeClassName="right-3 top-4 flex size-9 sm:top-3 items-center justify-center p-0" className="max-h-[min(88svh,52rem)] gap-0 overflow-hidden px-0 pt-0 sm:max-h-[min(88svh,52rem)] sm:max-w-5xl">
        <DialogTitle className="sr-only">Chat</DialogTitle>
        <DialogDescription className="sr-only">Your conversations and group chats</DialogDescription>
        {/* As tall as the conversation needs (the list beside it doesn't make it taller: it scrolls), from a start. */}
        {/* Taller while a group is made, so the people to pick from aren't squeezed by the ones picked. */}
        <div className={cn("flex min-h-[min(26rem,80svh)] flex-1", mode === "group" && "min-h-[min(44rem,84svh)]")}>
          {/* The conversations (on a phone: until one is picked). */}
          <aside className={cn("flex min-h-0 w-full flex-col border-r border-[var(--panel-border)] sm:w-80 sm:shrink-0 sm:[contain:size]", picked && "hidden sm:flex")}>
            <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4 pr-15 sm:pr-4">
              {mode === "list" ? (
                <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
                  <MessageSquare className="size-4 text-primary" /> Chat
                </h2>
              ) : (
                <button type="button" onClick={reset} data-chat-back
                  className="flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground">
                  <ArrowLeft className="size-4" /> {mode === "group" ? "New group" : "New chat"}
                </button>
              )}
              {mode === "list" && anyUnread ? (
                <Button size="sm" variant="ghost" className="ml-auto px-2" data-chat-mark-all-read disabled={marking} onClick={markAllRead}
                  title="Mark every conversation read">
                  {marking ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCheck className="size-3.5" />}
                  <span className={cn(list?.starts && "sr-only")}>Mark all read</span>
                </Button>
              ) : null}
              {list?.starts && mode === "list" ? (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" data-chat-new onClick={() => { setMode("new"); setFind(""); }}>
                    <Plus className="size-3.5" /> Chat
                  </Button>
                  <Button size="sm" variant="outline" data-chat-new-group onClick={() => { setMode("group"); setFind(""); }}>
                    <Users className="size-3.5" /> Group
                  </Button>
                </div>
              ) : null}
            </div>

            {mode === "group" ? (
              <div className="space-y-2 px-4 pb-2">
                <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={80} data-group-name-input
                  placeholder="Group name" aria-label="Group name" className="h-8 text-sm" />
                {members.length ? (
                  <div className="flex items-center justify-between text-[0.7rem] text-muted-foreground">
                    <span data-group-picked-count>{members.length} picked</span>
                    <button type="button" onClick={() => setMembers([])} data-group-clear
                      className="cursor-pointer font-medium hover:text-foreground">Clear</button>
                  </div>
                ) : null}
                {members.length ? (
                  // Two rows or so, then it scrolls: many picked don't push the list off the window.
                  <div className="flex max-h-[3.6rem] flex-wrap gap-1 overflow-y-auto overscroll-contain" data-group-picked>
                    {members.map((id) => (
                      <button key={id} type="button" onClick={() => toggle(id)} data-group-picked-person={id} data-client={isClient(id) || undefined}
                        className={cn("cursor-pointer rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium",
                          isClient(id) ? "bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300" : "bg-primary/12 text-primary hover:bg-primary/20")}>
                        {nameOf(id)}{isClient(id) ? " · client" : ""} ×
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="px-4 pb-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={find} onChange={(e) => setFind(e.target.value)} className="h-8 pl-8 text-sm" data-chat-find
                  placeholder={mode === "list" ? "Search conversations" : "Find someone"} aria-label={mode === "list" ? "Search conversations" : "Find someone"} />
              </div>
              {mode !== "list" ? <PeopleSide side={side} onSide={setSide} people={list?.people ?? []} picked={members} className="mt-2" /> : null}
              {mode === "group" && people.length > 1 ? (
                <button type="button" onClick={toggleAll} data-group-select-all={allShown ? "off" : "on"}
                  className="mt-2 flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-1 text-xs font-semibold text-primary hover:bg-muted">
                  <span className={cn("flex size-4 items-center justify-center rounded border", allShown ? "border-primary bg-primary text-primary-foreground" : "border-[var(--panel-border)]")}>
                    {allShown ? <Check className="size-3" /> : null}
                  </span>
                  {allShown ? "Unselect all" : `Select all ${people.length}${q ? " found" : side === "clients" ? " clients" : ""}`}
                </button>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
              {!list ? (
                <p className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</p>
              ) : mode !== "list" ? (
                people.length ? people.map((p) => {
                  const on = members.includes(p.id);
                  return (
                    <button key={p.id} type="button" data-chat-person={p.id} aria-pressed={mode === "group" ? on : undefined}
                      onClick={() => (mode === "group" ? toggle(p.id) : pickPerson(p.id))}
                      className={cn("flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted", on && "bg-primary/8")}>
                      <Avatar name={p.name} online={isOnline(seen[p.id])} className="size-8" />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {p.name}
                        {p.client && p.company ? <span className="font-normal text-muted-foreground"> · {p.company}</span> : null}
                      </span>
                      {isOnline(seen[p.id]) ? (
                        <span className="shrink-0 text-[0.68rem] font-medium text-emerald-600 dark:text-emerald-400">Online</span>
                      ) : lastOn(p.id) ? (
                        <span data-last-on className="shrink-0 text-[0.68rem] text-muted-foreground" title="Last on Lighthouse">{lastOn(p.id)}</span>
                      ) : null}
                      {mode === "group" ? (
                        <span className={cn("flex size-4.5 items-center justify-center rounded border", on ? "border-primary bg-primary text-primary-foreground" : "border-[var(--panel-border)]")}>
                          {on ? <Check className="size-3" /> : null}
                        </span>
                      ) : null}
                    </button>
                  );
                }) : (
                  <p className="px-3 py-6 text-sm text-muted-foreground">
                    {q ? "No one by that name." : side === "clients" ? "No clients to pick: a manager's are the clients on their projects." : "No one to pick."}
                  </p>
                )
              ) : items.length ? items.map((c) => (
                <button key={c.key} type="button" onClick={() => (c.kind === "group" ? pickGroup(c.id) : pickPerson(c.id))}
                  {...(c.kind === "group" ? { "data-chat-group": c.id } : { "data-chat-conversation": c.id })}
                  className={cn("flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted",
                    picked?.kind === c.kind && picked?.id === c.id && "bg-muted")}>
                  <Avatar name={c.name} group={c.kind === "group"} online={c.kind === "dm" && isOnline(seen[c.id])} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={cn("truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{c.name}</span>
                      <span className="shrink-0 text-[0.68rem] text-muted-foreground">{when(c.at)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <span className={cn("truncate text-xs", c.unread ? "text-foreground" : "text-muted-foreground")}>{c.preview}</span>
                      {c.unread ? (
                        <span data-chat-unread className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[0.6rem] font-bold text-primary-foreground">
                          {c.unread > 99 ? "99+" : c.unread}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              )) : (
                <p className="px-3 py-6 text-sm text-muted-foreground">
                  {q ? "Nothing by that name." : list.starts ? "No conversations yet. Start one with Chat or Group." : "No conversations yet."}
                </p>
              )}
            </div>

            {mode === "group" ? (
              <div className="border-t border-[var(--panel-border)] px-4 py-3">
                <Button className="w-full" data-group-create disabled={creating || !groupName.trim() || members.length < 2} onClick={createGroup}>
                  {creating ? <Loader2 className="size-4 animate-spin" /> : <Users className="size-4" />}
                  {members.length < 2 ? "Pick at least two people" : `Make the group (${members.length + 1} people)`}
                </Button>
              </div>
            ) : null}
          </aside>

          {/* The conversation. */}
          <section className={cn("min-h-0 min-w-0 flex-1 flex-col", picked ? "flex" : "hidden sm:flex")} data-chat-pane>
            {picked?.kind === "group" ? (
              <GroupThread key={picked.id} groupId={picked.id} people={list?.people ?? []} listClassName={GROUP_HEIGHT}
                onBack={() => setPicked(null)}
                onLeft={() => { setPicked(null); load(); }} />
            ) : chat ? (
              <>
                <header className="flex items-center gap-3 border-b border-[var(--panel-border)] px-4 py-3 pr-15">
                  <Button size="icon" variant="ghost" className="sm:hidden" aria-label="Back to the conversations" onClick={() => setPicked(null)}>
                    <ArrowLeft className="size-4" />
                  </Button>
                  <Avatar name={chat.person.name} online={isOnline(seen[chat.person.id])} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold" data-chat-with>{chat.person.name}</span>
                    {isOnline(seen[chat.person.id]) ? (
                      <span className="block text-xs text-emerald-600 dark:text-emerald-400">Online</span>
                    ) : lastOn(chat.person.id) ? (
                      <span className="block text-xs text-muted-foreground">Active {lastOn(chat.person.id).replace(/^Y/, "y")}</span>
                    ) : null}
                  </span>
                  {chat.messages.length ? (
                    <Button size="icon" variant="ghost" aria-label="Clear this chat for me" title="Clear chat (for you only)" data-chat-clear onClick={clearConversation}>
                      <Eraser className="size-4" />
                    </Button>
                  ) : null}
                </header>
                {/* The thread fills what's there, its messages taking the room. */}
                <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-2 [&>div]:flex-1 [&_[role=log]]:flex-1">
                  <NotificationThread key={chat.person.id}
                    anchorId={chat.anchor}
                    anchorUnread={chat.anchorUnread}
                    person={chat.person}
                    messages={chat.messages}
                    chatTo={chat.person.id}
                    listClassName={THREAD_HEIGHT} />
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                {loading ? <Loader2 className="size-5 animate-spin" /> : (
                  <>
                    <MessageSquare className="size-8 text-primary/50" />
                    <p>Pick a conversation{list?.starts ? ", or start one with Chat or Group" : ""}.</p>
                  </>
                )}
              </div>
            )}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
