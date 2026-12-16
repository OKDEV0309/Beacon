"use client";

/**
 * The live feed (Dec 2026, migration 20270416): what has to reach someone at once (a notification, a message, its
 * being read, a reaction, a group message) told over Realtime's websocket, in place of the bell and the conversations
 * asking every few seconds. One private channel per person, "user:<id>"; the database puts a small event on it the
 * moment something happens, and the bell, the conversations and the chat button each pick out the ones they want.
 * Realtime Broadcast only: never its database change feed (20270407: the live database's heaviest load).
 *
 * Pages that show work as it goes listen on shared channels (Dec 2026, 20270527100000; useTopic): "calls" for the
 * dashboard's Call Activity, "lead:<id>" for a lead's Conversation, in place of asking every few seconds all day.
 *
 * A tab out of sight for a while lets the websocket go (an idle connection still holds a socket and memory on the
 * Realtime server), and takes it up again on coming back, reading afresh what it missed ("reconnected"), but only in
 * a browser where Web Push shows desktop pop-ups meanwhile (desktop.js pushCovers()). Without it the tab keeps
 * listening, so its own desktop pop-up, chime and tab title still tell of a new one.
 *
 *   startLive(userId)          opened by <LiveFeed /> in the workspace, closed with it; says "I'm here" while in sight
 *   useSeen(ids, enabled)      when those people were last on (who's online), asked straight of the database
 *   useLive(events, handler)   handler(event, payload) for those events, while mounted
 *   useTopic(topic, handler)   a shared channel ("calls", "lead:<id>"), while mounted and in sight
 */

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { pushCovers } from "@/features/notifications/desktop";

// Out of sight this long: the websocket goes, until the tab is looked at again.
const AWAY_MS = 5 * 60_000;
// How often an open page says "I'm here" while in sight (who's online in the chat; 20270528100000).
const HERE_MS = 2 * 60_000;

const listeners = new Set();
let current = null; // { userId, supabase, channel, joined, hiddenTimer, stop }

const emit = (event, payload) => {
  for (const l of listeners) {
    if (l.events.includes(event)) {
      try { l.handler.current(event, payload ?? {}); } catch { /* one listener's fault stays its own */ }
    }
  }
};

function open(state) {
  const channel = state.supabase.channel(`user:${state.userId}`, { config: { private: true } });
  channel.on("broadcast", { event: "*" }, ({ event, payload }) => emit(event, payload));
  state.channel = channel;
  // Private: Realtime checks who is joining from the signed-in session's token.
  state.supabase.realtime.setAuth().finally(() => {
    if (current !== state || state.channel !== channel) return;
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      // Back after a drop, or after the tab was away: anything sent meanwhile was missed.
      if (state.joined) emit("reconnected");
      state.joined = true;
    });
  });
}

function close(state) {
  if (!state.channel) return;
  const channel = state.channel;
  state.channel = null;
  state.supabase.removeChannel(channel); // the last channel: the websocket closes
}

export function startLive(userId) {
  if (!userId) return () => {};
  if (current?.userId === userId) return () => {};
  stopLive();
  const state = { userId, supabase: createClient(), channel: null, joined: false, hiddenTimer: null };
  current = state;
  open(state);
  // Straight to the database, not through the app's server: online in the chat, and "last on" after.
  const here = () => { if (!document.hidden) state.supabase.rpc("i_am_here").then(() => {}, () => {}); };
  here();
  const hereTimer = setInterval(here, HERE_MS);

  const onVisibility = () => {
    clearTimeout(state.hiddenTimer);
    if (!document.hidden) here();
    if (document.hidden) {
      // Only when the push worker shows what comes meanwhile: otherwise nothing new would reach a tab out of sight.
      state.hiddenTimer = setTimeout(() => { if (document.hidden && pushCovers()) close(state); }, AWAY_MS);
    } else if (!state.channel) {
      open(state);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  state.stop = () => {
    clearTimeout(state.hiddenTimer);
    clearInterval(hereTimer);
    document.removeEventListener("visibilitychange", onVisibility);
    close(state);
  };
  return stopLive;
}

export function stopLive() {
  if (!current) return;
  const state = current;
  current = null;
  state.stop?.();
}

/** Calls handler(event, payload) for each of `events` that comes in while mounted. */
export function useLive(events, handler) {
  const ref = useRef(handler);
  ref.current = handler;
  const key = events.join(",");
  useEffect(() => {
    const entry = { events: key.split(","), handler: ref };
    listeners.add(entry);
    return () => listeners.delete(entry);
  }, [key]);
}

/**
 * A shared channel ("calls", "lead:<id>"; 20270527100000) for as long as the component is mounted and `enabled`
 * (a component leaves it while its tab is out of sight, and reads afresh on coming back): handler(event, payload)
 * for each event on it, and ("reconnected") after a drop, when anything sent meanwhile was missed. On the same
 * websocket as the person's own channel.
 */
export function useTopic(topic, handler, enabled = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!topic || !enabled) return;
    const supabase = createClient();
    const channel = supabase.channel(topic, { config: { private: true } });
    let gone = false;
    let joined = false;
    channel.on("broadcast", { event: "*" }, ({ event, payload }) => {
      try { ref.current(event, payload ?? {}); } catch { /* the handler's fault stays its own */ }
    });
    supabase.realtime.setAuth().finally(() => {
      if (gone) return;
      channel.subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (joined) ref.current("reconnected", {});
        joined = true;
      });
    });
    return () => {
      gone = true;
      supabase.removeChannel(channel);
    };
  }, [topic, enabled]);
}

/** Whether the page is in sight (its tab chosen, the window not minimized). */
export function usePageVisible() {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return visible;
}

// Online: seen in the last this long (the page says so every two minutes while in sight).
export const ONLINE_MS = 5 * 60_000;

/**
 * When these people were last on, as { [id]: ISO time } (20270528100000: seen_of), asked straight of the database (not
 * the app's server) while `enabled`, and again every minute. A client is told only of Signature's people.
 */
export function useSeen(ids, enabled = true) {
  const [seen, setSeen] = useState({});
  const key = [...new Set(ids.filter(Boolean).map(Number))].sort((a, b) => a - b).join(",");
  useEffect(() => {
    if (!enabled || !key) return undefined;
    const supabase = createClient();
    let gone = false;
    const ask = () => {
      if (document.hidden) return;
      supabase.rpc("seen_of", { p_ids: key.split(",").map(Number) }).then(({ data }) => {
        if (gone || !data) return;
        setSeen(Object.fromEntries(data.map((r) => [r.user_id, r.seen_at])));
      }, () => {});
    };
    ask();
    const t = setInterval(ask, 60_000);
    return () => { gone = true; clearInterval(t); };
  }, [key, enabled]);
  return seen;
}
