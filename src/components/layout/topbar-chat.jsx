"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MessageSquare, NotebookPen, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { usePhone } from "@/features/phone/phone";
import { createClient } from "@/lib/supabase/client";
import ChatWindow from "@/features/notifications/components/chat-window";
import { NOTIFICATIONS_CHANGED } from "@/features/notifications/active-chat";
import { useLive } from "@/features/notifications/live";
import { useRole } from "@/components/layout/role-provider";
import { useScratchpad } from "@/features/scratchpad/scratchpad";

/**
 * The phone and the chat in the top bar, one small button each (Sean, Dec 2026: the button at the bottom right that
 * opened into both on hover took too many steps; the top bar is on every page, with search and notifications). The
 * phone opens the phone pad (staff, who have the phone); the Scratchpad, beside it, the same people's notepad; the chat
 * opens the chat window over the page.
 *
 * On the right of the bar; on a phone, whose bar has no room there (search, theme and notifications fill it), on the
 * left by the menu. The top bar puts one of each `place`; only the one for the screen's width shows (and asks).
 */
const WIDE = "(min-width: 640px)";
const subscribe = (fn) => {
  const q = window.matchMedia(WIDE);
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
};

export default function TopbarChat({ place = "right" }) {
  const wide = useSyncExternalStore(subscribe, () => window.matchMedia(WIDE).matches, () => true);
  return (place === "right") === wide ? <Buttons place={place} /> : null;
}

function Buttons({ place }) {
  const phone = usePhone();
  const pad = useScratchpad();
  const { user } = useRole();
  const me = user?.id ?? null;
  const [open, setOpen] = useState(false);

  // Messages not read yet, direct and in groups: a count on the chat button of its own (Sean, Dec 2026), as the bell
  // has. Read when the live feed says a message came (direct or in a group) or something was read (live.js; no asking
  // every few seconds), on coming back to the page, when something is read here, and on closing the chat window.
  const [unread, setUnread] = useState(0);
  const askRef = useRef(null);
  useEffect(() => {
    if (open) return undefined;
    const supabase = createClient();
    let cancelled = false;
    const ask = async () => {
      const { data, error } = await supabase.rpc("chat_unread");
      if (cancelled) return;
      if (!error && data) {
        setUnread((Number(data.direct) || 0) + (Number(data.groups) || 0));
        return;
      }
      // Without chat_unread() (the code deployed before migration 20270415 is run, Dec 2026): the direct messages
      // counted here, so the badge still shows; the groups join it once the migration is in.
      if (!me) return;
      const { count, error: countError } = await supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", me).eq("kind", "message").is("read_at", null);
      if (!cancelled && !countError) setUnread(count ?? 0);
    };
    askRef.current = ask;
    ask();
    const events = [NOTIFICATIONS_CHANGED, "focus"];
    events.forEach((e) => window.addEventListener(e, ask));
    return () => {
      cancelled = true;
      askRef.current = null;
      events.forEach((e) => window.removeEventListener(e, ask));
    };
  }, [open, me]);
  useLive(["notification", "group", "read", "reconnected"], (event, p) => {
    if (event === "notification" && p.kind !== "message") return;
    askRef.current?.();
  });

  return (
    <>
      {phone ? (
        <Button variant="outline" size="icon" className="size-8 sm:size-9" aria-label="Open the phone" title="Phone" data-phone-button
          onClick={() => phone.openPhone({})}>
          <Phone className="size-4" />
        </Button>
      ) : null}
      {/* The Scratchpad (Sean, Dec 2026: "the icon to open at the top right next to the phone button"). Not on a phone's
          narrow bar, which has no room for it beside the title: in its menu there (mobile-nav.jsx). */}
      {pad && place === "right" ? (
        <Button variant="outline" size="icon" className={cn("size-8 sm:size-9", pad.open && "border-amber-400 bg-amber-300/30 text-amber-700 dark:text-amber-300")}
          aria-label={pad.open ? "Close the scratchpad" : "Open the scratchpad"} aria-pressed={pad.open} title="Scratchpad" data-scratchpad-button
          onClick={pad.toggle}>
          <NotebookPen className="size-4" />
        </Button>
      ) : null}
      <Button variant="outline" size="icon" className="relative size-8 sm:size-9" aria-label={unread ? `Chat, ${unread} unread` : "Chat"}
        title="Chat" data-chat-button onClick={() => setOpen(true)}>
        <MessageSquare className="size-4" />
        {unread > 0 ? (
          // As the bell's: white on a strong red, ringed off the button.
          <span data-chat-button-unread
            className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[0.7rem] font-bold leading-none tabular-nums text-white shadow ring-2 ring-background">
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </Button>
      <ChatWindow open={open} onOpenChange={setOpen} />
    </>
  );
}
