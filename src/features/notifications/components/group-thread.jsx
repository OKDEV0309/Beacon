"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Eraser, Loader2, LogOut, Send, Smile, Trash2, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { addToChatGroup, clearChat, deleteChatMessage, leaveChatGroup } from "@/features/notifications/chat-actions";
import { announceNotificationsChanged } from "@/features/notifications/active-chat";
import { useLive } from "@/features/notifications/live";
import EmojiPicker from "@/features/notifications/components/emoji-picker";
import GifPicker from "@/features/notifications/components/gif-picker";
import { AttachFile, ChatFile } from "@/features/notifications/components/chat-file";
import PeopleSide, { onSide } from "@/features/notifications/components/people-side";
import LinkedText from "@/components/shared/linked-text";
import { initialsOf } from "@/lib/format";
import { reach } from "@/lib/reach";
import { cn } from "@/lib/utils";
import { useGrowingBox } from "@/lib/growing-box";

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (iso) => new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

/**
 * A group chat (Dec 2026), in the chat window: everyone's messages, each with who wrote it, kept up to date by the
 * live feed (live.js: a message in this group, or the feed back after a drop), as the direct messages are. Text, emoji and GIFs (GIPHY), as the
 * direct messages have. Whoever started the group
 * (or an administrator in it) adds people; anyone leaves.
 */
export default function GroupThread({ groupId, people = [], onLeft, onBack, listClassName }) {
  const [group, setGroup] = useState(null);
  const [members, setMembers] = useState([]);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  // Adding Signature's people or a client's (Sean, Dec 2026): Signature's to start with.
  const [side, setSide] = useState("staff");
  const [gone, setGone] = useState(false);
  const listRef = useRef(null);
  const boxRef = useRef(null);
  useGrowingBox(boxRef, text, 160); // grows with a long message, to 10rem, then scrolls
  const newest = useRef(0);
  const supabase = useRef(null);
  const pollRef = useRef(null);
  useLive(["group", "reconnected"], (event, p) => {
    if (event === "group" && Number(p.group_id) !== Number(groupId)) return;
    pollRef.current?.();
  });

  const take = useCallback((data) => {
    if (!data) { setGone(true); return; }
    setGroup(data.group);
    setMembers(data.members ?? []);
    const fresh = data.messages ?? [];
    if (fresh.length) {
      newest.current = Math.max(newest.current, ...fresh.map((m) => m.id));
      setMessages((ms) => [...ms, ...fresh.filter((m) => !ms.some((x) => x.id === m.id))]);
      announceNotificationsChanged();
    }
  }, []);

  useEffect(() => {
    supabase.current ??= createClient();
    let cancelled = false;
    let busy = false;
    newest.current = 0;
    setMessages([]);
    setGroup(null);
    setGone(false);
    let again = false; // an event came while reading: read once more after
    const poll = async () => {
      if (cancelled) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const { data, error } = await supabase.current.rpc("chat_group_open", { p_group: groupId, p_after: newest.current });
        if (!cancelled && !error) take(data);
      } finally {
        busy = false;
        if (again && !cancelled) { again = false; poll(); }
      }
    };
    pollRef.current = poll;
    poll();
    return () => { cancelled = true; pollRef.current = null; };
  }, [groupId, take]);

  // Always at the newest message.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  /** Send what's written, or a GIF or a file (Dec 2026; what's written stays for later). True once sent. */
  const send = async (attachment = null) => {
    const body = attachment ? "" : text.trim();
    if ((!body && !attachment) || sending) return false;
    setSending(true);
    const { data, error } = await supabase.current.rpc("chat_group_send", { p_group: groupId, p_body: body, p_attachment: attachment });
    setSending(false);
    if (error) { toast.error(error.message); return false; }
    if (!attachment) setText("");
    newest.current = Math.max(newest.current, data.id);
    setMessages((ms) => (ms.some((m) => m.id === data.id) ? ms : [...ms, data]));
    return true;
  };

  const insertEmoji = (e) => {
    const box = boxRef.current;
    const at = box ? box.selectionStart ?? text.length : text.length;
    const end = box ? box.selectionEnd ?? at : at;
    setText(`${text.slice(0, at)}${e}${text.slice(end)}`.slice(0, 1000));
    requestAnimationFrame(() => { box?.focus(); box?.setSelectionRange(at + e.length, at + e.length); });
  };

  const inIt = new Set(members.map((m) => m.id));
  const q = find.trim().toLowerCase();
  const addable = people.filter((p) => !inIt.has(p.id) && onSide(p, side) && (!q || p.name.toLowerCase().includes(q) || (p.company ?? "").toLowerCase().includes(q)));
  const add = async (id) => {
    const r = await reach(() => addToChatGroup(groupId, [id]));
    if (!r?.ok) { toast.error(r?.error ?? "They couldn't be added."); return; }
    const person = people.find((p) => p.id === id);
    setMembers((ms) => [...ms, { id, name: person?.name ?? "", active: true }]);
  };
  // A message I sent, deleted for everyone in the group (Jen, Dec 2026).
  const remove = async (m) => {
    if (!window.confirm("Delete this message? It's deleted for everyone in the group.")) return;
    const r = await reach(() => deleteChatMessage(m.id, { group: true }));
    if (!r?.ok) { toast.error(r?.error ?? "The message couldn't be deleted."); return; }
    setMessages((ms) => ms.map((x) => (x.id === m.id ? { ...x, deleted: true, body: "Message deleted", attachment: null } : x)));
  };
  // The group's messages so far, cleared from my own chat; the others keep theirs.
  const clear = async () => {
    if (!window.confirm(`Clear the messages in ${group?.name ?? "this group"} from your chat? Everyone else keeps theirs.`)) return;
    const r = await reach(() => clearChat({ group: groupId }));
    if (!r?.ok) { toast.error(r?.error ?? "The chat couldn't be cleared."); return; }
    setMessages([]);
    announceNotificationsChanged();
    toast.success("Cleared from your chat");
  };
  const leave = async () => {
    if (!window.confirm(`Leave ${group?.name ?? "this group"}? You won't see its messages any more.`)) return;
    const r = await reach(() => leaveChatGroup(groupId));
    if (!r?.ok) { toast.error(r?.error ?? "Couldn't leave the group."); return; }
    onLeft?.();
  };

  if (gone) {
    return <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">You're not in this group any more.</div>;
  }

  let lastDay = null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-group-thread={groupId}>
      <header className="flex items-center gap-3 border-b border-[var(--panel-border)] px-4 py-3 pr-15">
        {onBack ? (
          <Button size="icon" variant="ghost" className="sm:hidden" aria-label="Back to the conversations" onClick={onBack}>
            <ArrowLeft className="size-4" />
          </Button>
        ) : null}
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/10 text-primary">
          <Users className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold" data-group-name>{group?.name ?? "…"}</span>
          <span className="block truncate text-xs text-muted-foreground" data-group-members title={members.map((m) => m.name).join(", ")}>
            {members.length ? `${members.length} people: ${members.map((m) => m.name.split(" ")[0]).join(", ")}` : ""}
          </span>
        </span>
        {group?.mayAdd ? (
          <Button size="sm" variant={adding ? "secondary" : "outline"} data-group-add onClick={() => { setAdding((a) => !a); setFind(""); setSide("staff"); }}>
            <UserPlus className="size-3.5" /> Add people
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" aria-label="Clear this chat for me" title="Clear chat (for you only)" data-chat-clear onClick={clear}>
          <Eraser className="size-4" />
        </Button>
        <Button size="icon" variant="ghost" aria-label="Leave the group" title="Leave the group" data-group-leave onClick={leave}>
          <LogOut className="size-4" />
        </Button>
      </header>

      {adding ? (
        <div className="border-b border-[var(--panel-border)] px-4 py-3">
          <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find someone" aria-label="Find someone" className="h-8 text-sm" />
          <PeopleSide side={side} onSide={setSide} people={people.filter((p) => !inIt.has(p.id))} className="mt-2" />
          <div className="mt-2 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
            {addable.length ? addable.slice(0, 40).map((p) => (
              <button key={p.id} type="button" data-group-add-person={p.id} onClick={() => add(p.id)}
                className="cursor-pointer rounded-md border border-[var(--panel-border)] px-2 py-1 text-xs transition-colors hover:border-primary/50 hover:text-primary">
                + {p.name}{p.client && p.company ? <span className="text-muted-foreground"> · {p.company}</span> : null}
              </button>
            )) : <span className="text-xs text-muted-foreground">No one else to add.</span>}
          </div>
        </div>
      ) : null}

      <div ref={listRef} role="log" aria-label={`Group ${group?.name ?? ""}`} aria-live="polite"
        className={cn("min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-4", listClassName)}>
        {!group ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading…</p>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No messages yet. Write below to start.</p>
        ) : messages.map((m, i) => {
          const d = day(m.created_at);
          const showDay = d !== lastDay;
          lastDay = d;
          const prev = messages[i - 1];
          const showName = !m.mine && (showDay || prev?.sender?.id !== m.sender?.id);
          return (
            <div key={m.id}>
              {showDay ? <p className="my-3 text-center text-[0.65rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">{d}</p> : null}
              <div className={cn("group flex items-end gap-2", m.mine && "justify-end")} data-group-message={m.id} data-message-deleted={m.deleted || undefined}>
                {m.mine && !m.deleted ? (
                  <button type="button" onClick={() => remove(m)} aria-label="Delete this message" title="Delete" data-delete-message={m.id}
                    className="mb-2 flex size-7 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive focus:opacity-100 group-hover:opacity-100">
                    <Trash2 className="size-4" />
                  </button>
                ) : null}
                {!m.mine ? (
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.6rem] font-bold text-muted-foreground", !showName && "invisible")}>
                    {initialsOf(m.sender?.name ?? "")}
                  </span>
                ) : null}
                <div className={cn("max-w-[75%] rounded-2xl px-3.5 py-2 text-sm",
                  m.deleted ? "border border-dashed border-[var(--panel-border)] italic text-muted-foreground"
                    : m.mine ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-muted")}>
                  {showName ? <p className="mb-0.5 text-[0.7rem] font-semibold text-primary">{m.sender?.name}</p> : null}
                  {m.attachment?.kind === "gif" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.attachment.url} alt={m.attachment.title || "GIF"} width={m.attachment.width} height={m.attachment.height}
                      loading="lazy" data-gif-message className="my-0.5 block h-auto max-h-64 w-auto max-w-full rounded-xl"
                      onLoad={() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }} />
                  ) : null}
                  {m.attachment?.kind === "file" ? (
                    <ChatFile att={m.attachment} mine={m.mine} onLoad={() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; }} />
                  ) : null}
                  {m.deleted ? <p>{m.mine ? "You deleted this message" : "Message deleted"}</p>
                    : m.body ? <p className="whitespace-pre-wrap break-words"><LinkedText text={m.body} /></p> : null}
                  <p className={cn("mt-0.5 text-right text-[0.62rem]", m.mine && !m.deleted ? "text-primary-foreground/70" : "text-muted-foreground")}>{time(m.created_at)}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <form className="flex items-end gap-2 border-t border-[var(--panel-border)] px-4 py-3"
        onSubmit={(e) => { e.preventDefault(); send(); }}>
        <div className="flex shrink-0 items-center pb-0.5">
          <EmojiPicker onPick={insertEmoji}>
            <Button type="button" variant="ghost" size="icon" aria-label="Add an emoji" title="Emoji" data-emoji-open><Smile /></Button>
          </EmojiPicker>
          <GifPicker onPick={(g) => send({ kind: "gif", url: g.url, still: g.still, width: g.width, height: g.height, title: g.title })}>
            <Button type="button" variant="ghost" size="icon" aria-label="Send a GIF" title="GIF" data-gif-open>
              <span className="rounded border border-current px-0.5 text-[0.6rem] font-bold leading-tight">GIF</span>
            </Button>
          </GifPicker>
          <AttachFile onSend={send} disabled={sending} />
        </div>
        <Textarea ref={boxRef} name="body" rows={1} value={text} maxLength={1000} aria-label="Message the group"
          placeholder="Message the group" className="max-h-40 min-h-10 flex-1 resize-none overflow-y-auto"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <Button type="submit" size="icon" disabled={!text.trim() || sending} aria-label="Send">
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </Button>
      </form>
    </div>
  );
}
