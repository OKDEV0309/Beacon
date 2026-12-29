"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  ArrowDownRight, ChevronUp, CircleDot, CircleX, Clock, Delete, GripHorizontal, Grid3x3, MicOff, Pause, Phone, PhoneIncoming,
  Minus, PhoneMissed, PhoneOff, PhoneOutgoing, Play, Settings, Square, UserRound, X,
} from "lucide-react";
import Link from "@/components/shared/intent-link";
import { createClient } from "@/lib/supabase/client";
import { KEYS, callClock, dialable, formatDial, numberOfTel, searchDigits, telOf } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { colorFor, initialsOf } from "@/lib/format";
import { toast } from "sonner";
import { deviceLine } from "@/features/phone/lines";
import { createTwilioLine } from "@/features/phone/twilio-line";
import CallerIdPicker, { useCallerId } from "@/features/phone/caller-id";
import { CallScene, SCENE_NAMES } from "@/features/phone/call-scenes";
import {
  RINGTONES, closeCallNotification, keepRingtone, previewRingtone, readRingtone, showCallNotification, startRingtone,
} from "@/features/phone/incoming";
import { soundOn } from "@/features/notifications/sound";

const PhoneContext = createContext(null);

/** The phone, for anything that wants to open it: { openPhone({ number, leadId, call }), ring({ number }) }. */
export const usePhone = () => useContext(PhoneContext);

// Where the phone's window was moved to, in this browser: { x, y } from the top left, or none (docked in the corner).
const POS_KEY = "lighthouse.phone.position";
// How big the phone is (Jen, Dec 2026: "way too big … an option to size it"), kept on this computer: 60% to full size.
const SIZE_KEY = "lighthouse.phone.size";
const SIZE_MIN = 0.6;
const readSize = () => {
  try {
    const v = Number(localStorage.getItem(SIZE_KEY));
    return Number.isFinite(v) && v >= SIZE_MIN && v <= 1 ? v : 1;
  } catch {
    return 1;
  }
};
const keepSize = (v) => {
  try {
    localStorage.setItem(SIZE_KEY, String(v));
  } catch {
    // Storage off: it stays this size until the page is left.
  }
};

/**
 * The phone's wallpaper, chosen under its Settings (Sean, Oct 2026): light
 * gradients behind the keypad (globals.css, .phone-screen[data-wallpaper]),
 * each with a deeper take in the dark theme. Kept on this computer.
 */
export const WALLPAPERS = [
  ["plain", "Plain"], ["mist", "Mist"], ["dawn", "Dawn"], ["lagoon", "Lagoon"], ["orchid", "Orchid"],
  ["meadow", "Meadow"], ["ember", "Ember"], ["nebula", "Nebula"], ["signature", "Signature"],
];
const WALLPAPER_KEY = "lighthouse.phone.wallpaper";
const readWallpaper = () => {
  try {
    const w = localStorage.getItem(WALLPAPER_KEY);
    return WALLPAPERS.some(([k]) => k === w) ? w : "plain";
  } catch {
    return "plain";
  }
};
/**
 * Behind a call ringing or on (Sean, Nov 2026), picked under the phone's Settings: light drifting in
 * the call's colours (globals.css), nothing, or a scene drawn live in the manner of an anime's sky
 * (call-scenes.jsx). Kept on this computer.
 */
export const CALL_BACKGROUNDS = [
  ["light", "Moving light"], ["none", "None"], ["sakura", "Sakura dusk"], ["starfall", "Starfall"],
  ["neon", "Neon city"], ["moonlit", "Moonlit sea"],
];
const CALL_FILMS = SCENE_NAMES;
const CALL_BACKGROUND_KEY = "lighthouse.phone.call-background";
const readCallBackground = () => {
  try {
    const b = localStorage.getItem(CALL_BACKGROUND_KEY);
    return CALL_BACKGROUNDS.some(([k]) => k === b) ? b : "light";
  } catch {
    return "light";
  }
};
const readPos = () => {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? "null");
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
  } catch {
    return null;
  }
};
const keepPos = (p) => {
  try {
    if (p) localStorage.setItem(POS_KEY, JSON.stringify(p));
    else localStorage.removeItem(POS_KEY);
  } catch {
    // Storage off: it stays where it is until the page is left.
  }
};
// The window's margin from the screen's edges, and how far an arrow key moves it.
const EDGE = 8;
const STEP = 24;
// How long a call coming in rings before it is missed, and how long a test call waits to ring.
// A real call's ring ends when Twilio gives up on it (45s, then voicemail: app/api/twilio/voice); this is a backstop.
const RING_MS = 60_000;
const TEST_DELAY_MS = 5_000;
// A test call's number when no call has been made yet.
const TEST_NUMBER = "6025550100";

// The calls made and taken in this browser, newest first: a convenience for calling back, kept here only.
// Each { number, leadId, co, at, ms, dir: "out" | "in", missed?, declined?, test? }.
const RECENT_KEY = "lighthouse.phone.recent";
const readRecent = () => {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.slice(0, 15) : [];
  } catch {
    return [];
  }
};
const keepRecent = (list) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 15)));
  } catch {
    // Storage off (a private window): the list lasts as long as the page.
  }
};

// What on the window does something when pressed, so a drag never starts there.
const PRESSABLE = "button, a, input, textarea, select, label, [role=button]";

/**
 * The phone in Lighthouse (Oct 2026), for the staff, opened by a phone link
 * (it has no button of its own) or a call ringing: a keypad
 * and number, the lead the number belongs to, the call with its timer, its
 * controls, the calls made and taken lately, and a call coming in, ringing,
 * to answer or decline here or on the desktop notification. Every phone link
 * in the workspace (a lead's Call buttons, a number in a list) opens it and
 * calls. Its window is dragged anywhere by any part of it that is not a
 * button or the number.
 *
 * Calls go through a line (lines.js). With Twilio's keys on the server, the
 * Twilio line (twilio-line.js): calls made and taken in the browser, with
 * mute, keypad tones and recording, and a call hung up at the other end
 * ending here too. Without them, the computer's own calling
 * app, PanTerra's Streams when it is the default for phone links: Lighthouse
 * hands it the number and keeps the time, but cannot hear the call, so mute,
 * hold, tones and recording stay off, and calls coming in ring in Streams,
 * until a PanTerra line connects. A test call shows how a call coming in
 * rings, meanwhile. Nor can it see such a call end: End (or the next lead's
 * Call button) stops its timer. A call ended goes under Recent, and the
 * keypad is blank for the next.
 *
 * `tracked`: an account manager or agent, whose calls count as time worked
 * (the activity tracker counts a phone link pressed; a number dialed here is
 * reported the same way).
 */
export function PhoneProvider({ children, tracked = false }) {
  // The device line until the Twilio line is ready (or for good, while the server has no Twilio keys).
  const [line, setLine] = useState(deviceLine);
  useEffect(() => {
    let gone = false;
    let made = null;
    createTwilioLine().then(
      (l) => {
        if (gone) l?.destroy();
        else if (l) setLine((made = l));
      },
      (err) => console.warn("[phone] Twilio line unavailable:", err?.message ?? err)
    );
    return () => {
      gone = true;
      made?.destroy();
    };
  }, []);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("keypad");
  const [value, setValue] = useState("");
  const [lead, setLead] = useState(null); // { id, co, contact, city } or null
  // The number calls go out from: "" for Auto, the project's local line (Nov 2026).
  const [callerId, setCallerId] = useCallerId();
  // The lead sheet open, if one is: a number dialed that is on no lead goes out in its project's area code (Sean, Dec 2026).
  const path = usePathname();
  const pageLead = (() => { const m = /^\/leads\/([1-9]\d{0,17})(?:\/|$)/.exec(path ?? ""); return m ? Number(m[1]) : null; })();
  const leadRef = useRef(null); // the same, for a missed call recorded later by its timer
  const [checked, setChecked] = useState(null); // the digits whose lookup has answered
  const lookingUp = useRef(null); // the digits being looked up (a ref: setting it must not run the lookup again)
  // The call on: { number, lead, startedAt, answeredAt, dir, test, lineId }; none once ended. answeredAt: null while
  // a call out still rings (on a line that says when it is answered); its time is counted from then.
  const [call, setCall] = useState(null);
  const callRef = useRef(null);
  useEffect(() => {
    callRef.current = call;
  }, [call]);
  const [ringing, setRinging] = useState(null); // a call coming in: { id, number, test }
  const ringingRef = useRef(null);
  const stopRing = useRef(null);
  const missTimer = useRef(null);
  const [testIn, setTestIn] = useState(null); // when a test call will ring
  const testTimer = useRef(null);
  const [now, setNow] = useState(Date.now());
  const [controls, setControls] = useState({ muted: false, held: false, recording: false, keys: false });
  // The keys pressed during the call (an office's menu: "press 1…"), shown so a press is seen to have gone.
  const [keysSent, setKeysSent] = useState("");
  const [recent, setRecent] = useState([]);
  const [wallpaper, setWallpaperState] = useState("plain");
  const [callBackground, setCallBackgroundState] = useState("light");
  useEffect(() => setCallBackgroundState(readCallBackground()), []);
  const setCallBackground = (b) => {
    setCallBackgroundState(b);
    try {
      localStorage.setItem(CALL_BACKGROUND_KEY, b);
    } catch {
      // Private browsing: it lasts until the page is closed.
    }
  };
  useEffect(() => setWallpaperState(readWallpaper()), []);
  const setWallpaper = (w) => {
    setWallpaperState(w);
    try {
      localStorage.setItem(WALLPAPER_KEY, w);
    } catch {
      // Private browsing: it lasts until the page is closed.
    }
  };
  const inputRef = useRef(null);
  const active = Boolean(call);
  // The window: docked in the corner (pos null), or wherever it was dragged; always docked on a small screen.
  const [pos, setPos] = useState(null);
  const [small, setSmall] = useState(false);
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef(null);
  const drag = useRef(null);
  const placed = pos && !small;
  // Its size (Settings), and minimized to a small bar (Jen, Dec 2026: "in my way … I don't want to have to close the
  // phone pad and reopen again"): the call goes on; a call coming in, or the phone opened for a call, brings it back.
  const [scale, setScaleState] = useState(1);
  const setScale = useCallback((v) => {
    setScaleState(v);
    keepSize(v);
  }, []);
  const [mini, setMini] = useState(false);
  useEffect(() => setScaleState(readSize()), []);

  useEffect(() => {
    setRecent(readRecent());
    setPos(readPos());
    const mq = window.matchMedia("(max-width: 640px)");
    const on = () => setSmall(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // Kept on the screen: as it is dragged, when the window grows (Recent, the call's controls), and when the screen shrinks.
  const clamp = useCallback((p) => {
    // As it shows on the screen: its size (zoom) and minimized taken in.
    const r = panelRef.current?.getBoundingClientRect();
    const w = r?.width || 320;
    const h = r?.height || 480;
    return {
      x: Math.round(Math.min(Math.max(EDGE, p.x), Math.max(EDGE, window.innerWidth - w - EDGE))),
      y: Math.round(Math.min(Math.max(EDGE, p.y), Math.max(EDGE, window.innerHeight - h - EDGE))),
    };
  }, []);
  useEffect(() => {
    if (!open || !placed) return;
    const fit = () => setPos((p) => (p ? clamp(p) : p));
    const ro = new ResizeObserver(fit);
    if (panelRef.current) ro.observe(panelRef.current);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [open, placed, clamp]);

  const moveTo = useCallback((p) => {
    const next = clamp(p);
    setPos(next);
    keepPos(next);
  }, [clamp]);
  const dock = useCallback(() => {
    setPos(null);
    keepPos(null);
  }, []);

  // Dragged by any part of the window that is not pressed for something else (a button, the number, a link),
  // nor a list's scroll bar; double-clicking its title bar docks it again.
  const onDragStart = (e) => {
    if (small || e.button !== 0) return;
    const t = e.target;
    if (!(t instanceof Element) || t.closest(PRESSABLE)) return;
    if (t.clientWidth && t.scrollHeight > t.clientHeight && e.nativeEvent.offsetX > t.clientWidth) return;
    const r = panelRef.current?.getBoundingClientRect();
    if (!r) return;
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };
  const onDragMove = (e) => {
    if (!drag.current) return;
    setPos(clamp({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy }));
  };
  const onDragEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    setPos((p) => {
      keepPos(p);
      return p;
    });
  };
  // The arrow keys move it from the grip, a step at a time (three with Shift).
  const onGripKey = (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || small) return;
    e.preventDefault();
    const r = panelRef.current?.getBoundingClientRect();
    if (!r) return;
    const n = e.shiftKey ? STEP * 3 : STEP;
    moveTo({ x: r.left + d[0] * n, y: r.top + d[1] * n });
  };

  // Messages popping up in the corner move aside while the phone is open there (globals.css).
  useEffect(() => {
    const docked = open && !placed;
    document.documentElement.toggleAttribute("data-phone-open", docked);
    return () => document.documentElement.removeAttribute("data-phone-open");
  }, [open, placed]);

  // The call's timer.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);

  // A call on, or ringing, is work: nobody is signed out for being on the phone (IdleGuard counts this).
  useEffect(() => {
    if (!active && !ringing) return;
    const say = () => window.dispatchEvent(new Event("lighthouse:activity"));
    say();
    const t = setInterval(say, 30_000);
    return () => clearInterval(t);
  }, [active, ringing]);

  // The lead a full number belongs to, looked up once per number (Row Level Security decides which).
  const dialed = active ? call.number : ringing ? ringing.number : value;
  useEffect(() => {
    const digits = searchDigits(dialed);
    if (!digits) {
      if (!active) setLead(null);
      return;
    }
    if (lookingUp.current === digits) return;
    lookingUp.current = digits;
    let gone = false;
    fetch(`/api/lead-options?q=${digits}`)
      // A lookup that fails is no answer, not "No lead with this number".
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(({ leads }) => {
        if (gone) return;
        // A Call button names its lead (kept, whichever of its numbers was called); else the first with the number.
        setLead((was) => (was?.id ? leads?.find((l) => l.id === was.id) ?? was : leads?.[0] ?? null));
        setChecked(digits);
      })
      // Naming the lead is a nicety: when it can't be read, the number is simply not named, and the call goes on.
      .catch(() => {});
    return () => {
      // A newer number (or the call starting) asks again.
      gone = true;
      lookingUp.current = null;
    };
  }, [dialed, active]);

  // A lead named by its id alone (a Call button's, a call under Recent): its name, from the id.
  useEffect(() => {
    if (!lead?.id || lead.co) return;
    let gone = false;
    fetch(`/api/lead-options?id=${lead.id}`)
      .then((r) => (r.ok ? r.json() : { leads: [] }))
      .then(({ leads }) => {
        if (!gone && leads?.[0]) setLead((was) => (was?.id === leads[0].id ? leads[0] : was));
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [lead?.id, lead?.co]);

  useEffect(() => {
    leadRef.current = lead;
  }, [lead]);

  const remember = useCallback((entry) => {
    setRecent((list) => {
      const next = [entry, ...list].slice(0, 15);
      keepRecent(next);
      return next;
    });
  }, []);

  const report = useCallback(
    (leadId) => {
      if (!tracked) return;
      createClient().rpc("track_activity", { p_kind: "call", p_lead: leadId ?? null }).then(() => {}, () => {});
    },
    [tracked]
  );

  const startCall = useCallback(
    (number, who, { fromLink = false } = {}) => {
      const tel = telOf(number);
      if (!tel || ringingRef.current) return;
      const lineId = line.call(tel, { leadId: who?.id ?? null, callerId: callerId || null, areaLeadId: pageLead });
      // A phone link pressed is already reported by the activity tracker; one dialed here is reported now.
      if (!fromLink) report(who?.id);
      setControls({ muted: false, held: false, recording: false, keys: false });
      setKeysSent("");
      const at = Date.now();
      setCall({ number: dialable(number), lead: who ?? null, startedAt: at, answeredAt: line.can.answered ? null : at, dir: "out", lineId });
      setNow(Date.now());
    },
    [line, report, callerId, pageLead]
  );

  // End: kept under Recent, then a blank keypad for the next call (Sean, Oct 2026); a lead's Call button calls again.
  const endCall = useCallback(() => {
    if (!call) return;
    if (!call.test) line.hangUp();
    const endedAt = Date.now();
    remember({
      number: call.number, leadId: call.lead?.id ?? lead?.id ?? null, co: call.lead?.co ?? lead?.co ?? null,
      at: call.startedAt, ms: call.answeredAt ? endedAt - call.answeredAt : 0, dir: call.dir ?? "out", test: call.test || undefined,
      noAnswer: !call.answeredAt || undefined,
    });
    setCall(null);
    setValue("");
    setLead(null);
    setChecked(null);
  }, [call, lead, line, remember]);

  // A call coming in: rings here (and on the desktop) until answered, declined, or missed after RING_MS.
  const stopRinging = useCallback((id) => {
    stopRing.current?.();
    stopRing.current = null;
    clearTimeout(missTimer.current);
    closeCallNotification(id);
    ringingRef.current = null;
    setRinging(null);
  }, []);

  const finishRing = useCallback(
    (outcome) => {
      const r = ringingRef.current;
      if (!r) return;
      if (outcome === "declined" && !r.test) line.decline(r.id);
      stopRinging(r.id);
      const who = leadRef.current;
      remember({
        number: r.number, leadId: who?.id ?? null, co: who?.co ?? null, at: r.at, ms: 0, dir: "in",
        missed: outcome === "missed" || undefined, declined: outcome === "declined" || undefined, test: r.test || undefined,
      });
    },
    [line, remember, stopRinging]
  );

  const answer = useCallback(() => {
    const r = ringingRef.current;
    if (!r) return;
    if (!r.test) line.answer(r.id);
    stopRinging(r.id);
    setControls({ muted: false, held: false, recording: false, keys: false });
    setKeysSent("");
    const at = Date.now();
    setCall({ number: r.number, lead, startedAt: at, answeredAt: at, dir: "in", test: r.test, lineId: r.test ? null : r.id });
    setNow(Date.now());
    setTab("keypad");
    setOpen(true);
  }, [line, lead, stopRinging]);
  const decline = useCallback(() => finishRing("declined"), [finishRing]);

  const ring = useCallback(
    ({ id = Date.now().toString(36), number, test = false, lead: likely = null }) => {
      // One call at a time: a call coming in during another is left to the line (busy, or its voicemail).
      if (ringingRef.current || call) return;
      const r = { id: String(id), number: dialable(number), test, at: Date.now() };
      ringingRef.current = r;
      setRinging(r);
      // The lead the caller is likely about, as the line rang it (Sean, Dec 2026: the one they called it on, to click
      // open); else the number's own lookup names one.
      setLead(likely?.id ? likely : null);
      setChecked(null);
      setTab("keypad");
      setOpen(true);
      stopRing.current?.();
      stopRing.current = startRingtone();
      const body = [likely?.co, formatDial(r.number)].filter(Boolean).join(" · ");
      showCallNotification({ id: r.id, title: test ? "Incoming call (test)" : "Incoming call", body }, () => setOpen(true));
      clearTimeout(missTimer.current);
      missTimer.current = setTimeout(() => finishRing("missed"), RING_MS);
    },
    [call, finishRing]
  );

  // Calls coming in on the line (none on the device line; the Twilio line rings here).
  useEffect(() => line.onIncoming((c) => ring({ id: c.id, number: c.number, lead: c.lead })), [line, ring]);

  // Whether calls coming in can ring here (the Twilio line; null on a line that has no say): { receiving, problem }.
  const [receiving, setReceiving] = useState(null);
  useEffect(() => {
    setReceiving(null);
    return line.onStatus?.(setReceiving);
  }, [line]);

  // A call out answered at the other end: its time starts now (until then it says Calling…).
  useEffect(
    () =>
      line.onAnswered(({ id }) => {
        setCall((c) => (c && c.lineId === id && !c.answeredAt ? { ...c, answeredAt: Date.now() } : c));
        setNow(Date.now());
      }),
    [line]
  );

  // The call's recording, as the line has it: started (by Record, or by "Record every call"), waiting
  // for the answer, stopped, or refused, saying why (the button goes back).
  useEffect(
    () =>
      line.onRecording?.(({ id, on, pending, auto, error }) => {
        if (!id || callRef.current?.lineId !== id) return;
        setControls((c) => ({ ...c, recording: on }));
        if (error) toast.error(error);
        else if (pending) toast(on ? "Recording starts when they answer" : "This call won't be recorded");
        else if (on) toast.success("Recording this call", {
          description: auto ? "Every call is recorded. Press Record to stop." : "When the call ends, it's in your notifications to play.",
        });
        else toast("Recording stopped");
      }),
    [line]
  );

  // A call ended on the line: hung up at the other end (kept under Recent, as End does), or the caller gone while it rang.
  const endCallRef = useRef(endCall);
  useEffect(() => {
    endCallRef.current = endCall;
  }, [endCall]);
  useEffect(
    () =>
      line.onEnded(({ id }) => {
        if (ringingRef.current?.id === id) finishRing("missed");
        else if (id && callRef.current?.lineId === id) endCallRef.current();
      }),
    [line, finishRing]
  );

  // Answer and Decline pressed on the desktop notification (public/sw.js passes them on).
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e) => {
      if (e.data?.type !== "lighthouse:call") return;
      const r = ringingRef.current;
      if (r && r.id === String(e.data.id)) {
        if (e.data.action === "answer") answer();
        else if (e.data.action === "decline") decline();
        else setOpen(true);
      } else {
        // A call already over (answered, declined, gone): its notification goes, whatever was pressed on it.
        closeCallNotification(String(e.data.id));
        if (e.data.action !== "decline") setOpen(true);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [answer, decline]);

  // A test call: rings after a few seconds, so there is time to look away and see the desktop notification too.
  const testCall = useCallback(() => {
    clearTimeout(testTimer.current);
    setTestIn(Date.now() + TEST_DELAY_MS);
    testTimer.current = setTimeout(() => {
      setTestIn(null);
      ring({ number: recent[0]?.number || TEST_NUMBER, test: true });
    }, TEST_DELAY_MS);
  }, [recent, ring]);
  const cancelTest = useCallback(() => {
    clearTimeout(testTimer.current);
    setTestIn(null);
  }, []);
  useEffect(() => () => {
    clearTimeout(testTimer.current);
    clearTimeout(missTimer.current);
    stopRing.current?.();
  }, []);

  /** Open the phone on a number (and its lead); `call`: dial it at once. */
  const openPhone = useCallback(
    ({ number = "", leadId = null, leadName = null, call: dialNow = false, fromLink = false } = {}) => {
      // One call at a time: show the one ringing, or going on. Except a call in the computer's calling app,
      // which Lighthouse cannot see end: calling the next lead ends it here, as if End had been pressed.
      setMini(false);
      const takeOver = active && dialNow && !line.can.hangUp && !call?.test;
      if (ringingRef.current || (active && !takeOver)) {
        setOpen(true);
        setTab("keypad");
        return;
      }
      if (takeOver) endCall();
      const v = dialable(number);
      // Named at once when the link says whose number it is; else by its id, a moment later.
      const who = leadId ? { id: leadId, ...(leadName ? { co: leadName } : {}) } : null;
      setValue(v);
      setLead(who);
      setChecked(null);
      setTab("keypad");
      setOpen(true);
      if (dialNow && v) startCall(v, who, { fromLink });
    },
    [active, call, endCall, line, startCall]
  );

  // Every phone link in the workspace opens the phone and calls: the number, and the lead it is on.
  useEffect(() => {
    const onClick = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href^="tel:"]') : null;
      if (!a || a.closest("[data-phone-window]")) return;
      e.preventDefault();
      const holder = a.closest("[data-lead-id]");
      const leadId = Number(holder?.getAttribute("data-lead-id"));
      openPhone({
        number: numberOfTel(a.getAttribute("href")), leadId: Number.isInteger(leadId) && leadId > 0 ? leadId : null,
        leadName: holder?.getAttribute("data-lead-name") || null, call: true, fromLink: true,
      });
    };
    // Bubbling, after the activity tracker (capturing) has counted the press.
    document.addEventListener("click", onClick);
    // And anything else that opens it ("lighthouse:phone", with openPhone's options): it has no button of its own.
    const onOpen = (e) => openPhone(e.detail ?? {});
    window.addEventListener("lighthouse:phone", onOpen);
    return () => {
      document.removeEventListener("click", onClick);
      window.removeEventListener("lighthouse:phone", onOpen);
    };
  }, [openPhone]);

  // Clear (Sean, Oct 2026): the whole number at once, and its lead.
  const clear = useCallback(() => {
    if (active) return;
    setValue("");
    setLead(null);
    setChecked(null);
    inputRef.current?.focus();
  }, [active]);

  const press = useCallback(
    (key) => {
      if (active) {
        if (line.can.tones) {
          line.tone(key);
          setKeysSent((k) => (k + key).slice(-24));
        }
        return;
      }
      setValue((v) => dialable(v + key));
      inputRef.current?.focus();
    },
    [active, line]
  );

  // The keyboard, while the phone is open (not minimized) and nothing else is being typed in.
  useEffect(() => {
    if (!open || mini) return;
    const onKey = (e) => {
      const t = e.target;
      const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !t.hasAttribute("data-phone-number");
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        // Only from inside the phone: Escape elsewhere is a dialog's or a menu's.
        if (t instanceof Element && t.closest("[data-phone-window]") && !active && !ringingRef.current) setOpen(false);
        return;
      }
      if (ringingRef.current || t?.hasAttribute?.("data-phone-number")) return; // ringing: its buttons; the number: its own keys
      if (/^[\d*#]$/.test(e.key)) {
        e.preventDefault();
        press(e.key);
      } else if (e.key === "Backspace" && !active) {
        e.preventDefault();
        setValue((v) => v.slice(0, -1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (active) endCall();
        else if (value) startCall(value, lead);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, mini, active, value, lead, press, startCall, endCall]);
  // A call coming in shows the whole phone, to answer it.
  useEffect(() => {
    if (ringing) setMini(false);
  }, [ringing]);

  const who = call?.lead?.co ? call.lead : lead;
  // `onCall`: the business a call is with while one is on (the Scratchpad's time stamp names it).
  const onCallId = active ? who?.id ?? null : null;
  const onCallCo = active ? who?.co ?? null : null;
  const context = useMemo(() => ({ openPhone, ring, active, onCall: onCallCo ? { id: onCallId, co: onCallCo } : null }),
    [openPhone, ring, active, onCallId, onCallCo]);
  const callLabel = call?.test ? "Test call" : call?.dir === "in" || line.can.hangUp ? "On the call" : "In your calling app";
  const ringingOut = active && !call.answeredAt;

  return (
    <PhoneContext.Provider value={context}>
      {children}
      {open ? (
        // The phone's window: over the page but not in its way (the page stays usable during a call), dragged
        // anywhere by any part of it that is not a button, docked above the phone button until it is.
        <div data-phone-window data-placed={placed ? "" : undefined}
          // Above an open dialog too (a call started from an appointment's window), and still pressable:
          // an open dialog turns the page's pointer events off (dialog.jsx keeps it open for the phone).
          className={cn("fixed z-[60] print:hidden", !placed && "bottom-4 right-4")}
          style={{ pointerEvents: "auto", ...(placed ? { left: pos.x, top: pos.y } : {}) }}>
          {mini ? (
            // Minimized (Jen, Dec 2026): a small bar, the call going on; dragged like the phone, opened again by its arrow.
            <div ref={panelRef} role="group" aria-label="Phone, minimized" data-phone-mini
              onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
              title={small ? undefined : "Drag to move it"}
              // Easy to spot over the page (Sean, Dec 2026: "mixed in with everything else on my screen"): solid, bold, with a
              // thick light ring and a glow; green while a call is on.
              className={cn("flex items-center gap-2 rounded-full py-2 pl-3.5 pr-2 text-white ring-[3px] ring-white/80 dark:ring-white/40",
                active ? "bg-emerald-600 shadow-[0_6px_24px_-4px_rgb(16_185_129/0.7)]" : "bg-primary shadow-[0_6px_24px_-4px_var(--primary)]",
                !small && "touch-none [&_button]:cursor-pointer", !small && (dragging ? "cursor-grabbing select-none" : "cursor-grab"))}>
              <Phone className={cn("size-4 shrink-0", active && "animate-pulse")} aria-hidden />
              <span className="min-w-0 max-w-[16rem] truncate text-sm">
                <span className="font-semibold">{active ? (ringingOut ? "Calling…" : callClock(now - call.answeredAt)) : "Phone"}</span>
                {active && who?.co ? <span className="opacity-85"> · {who.co}</span> : !active ? <span className="opacity-85"> · Ready</span> : null}
              </span>
              {active && (line.can.hangUp || call?.test) ? (
                <button type="button" onClick={endCall} aria-label="End the call" title="End the call" data-phone-mini-end
                  className="flex size-7 items-center justify-center rounded-full bg-rose-500 text-white ring-2 ring-white/70 transition-transform hover:scale-105 active:scale-95">
                  <PhoneOff className="size-3.5" />
                </button>
              ) : null}
              <button type="button" onClick={() => setMini(false)} aria-label="Open the phone" title="Open the phone" data-phone-restore
                className="rounded-full bg-white/20 p-1.5 text-white transition-colors hover:bg-white/35">
                <ChevronUp className="size-4" />
              </button>
            </div>
          ) : (
          // Its size, from Settings (Jen, Dec 2026): the whole phone, shown smaller.
          <div className="relative" style={scale < 1 ? { zoom: scale } : undefined} data-phone-size={scale}>
          {/* Made to look like a phone, so it stands out over the page (Sean, Oct 2026; globals.css): its side buttons. */}
          <span aria-hidden className="phone-side-key phone-side-key-left top-[5.5rem] h-7" />
          <span aria-hidden className="phone-side-key phone-side-key-left top-[8.75rem] h-12" />
          <span aria-hidden className="phone-side-key phone-side-key-left top-[12.25rem] h-12" />
          <span aria-hidden className="phone-side-key phone-side-key-right top-[9.5rem] h-16" />
          <section ref={panelRef} aria-label="Phone" data-phone-panel data-call={ringing ? "ringing" : active ? "active" : undefined}
            data-dragging={dragging || undefined}
            onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
            title={small ? undefined : "Drag anywhere to move it"}
            // One size whatever it shows, as a phone is (Nov 2026): what is longer (Settings, Recent) scrolls inside it.
            className={cn("phone-device animate-pop-in flex h-[41rem] w-[21rem] max-w-[calc(100vw-2rem)] flex-col",
              placed ? "max-h-[calc(100svh-1rem)]" : "max-h-[calc(100svh-2rem)]",
              !small && "touch-none [&_a]:cursor-pointer [&_button:not(:disabled)]:cursor-pointer [&_input]:cursor-text",
              !small && (dragging ? "cursor-grabbing select-none" : "cursor-grab"))}>
            {/* The screen: the camera's island at its top (a green light while a call is on), the home bar at its foot. */}
            {/* A scene behind a call: the screen takes the dark theme while it plays, so the call reads on it. */}
            <div className={cn("phone-screen flex min-h-0 flex-1 flex-col", (ringing || active) && CALL_FILMS.includes(callBackground) && "dark")}
              data-phone-screen data-wallpaper={wallpaper}>
              <div aria-hidden className="phone-island" data-live={active || ringing ? "" : undefined} />
              {/* A call ringing or on: soft light drifting behind it, its colours the call's (globals.css). */}
              {(ringing || active) && CALL_FILMS.includes(callBackground) ? (
                <div aria-hidden className="phone-call-scene" data-phone-film={callBackground}>
                  <CallScene scene={callBackground} />
                </div>
              ) : (ringing || active) && callBackground === "light" ? (
                <div aria-hidden className="phone-call-backdrop" data-mood={ringing ? "ringing" : ringingOut ? "calling" : "talking"} data-phone-backdrop>
                  <span /><span /><span />
                </div>
              ) : null}
              <header onDoubleClick={(e) => { if (!(e.target instanceof Element && e.target.closest(PRESSABLE))) dock(); }}
                data-phone-bar title={small ? undefined : "Drag anywhere to move · double-click here to put it back in the corner"}
                className="flex items-center justify-between gap-2 border-b border-[var(--panel-border)] px-3 pb-2 pt-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  {!small ? (
                    <button type="button" onKeyDown={onGripKey} aria-label="Move the phone: use the arrow keys" title="Drag the window to move it, or use the arrow keys here" data-phone-grip
                      className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                      <GripHorizontal className="size-4" />
                    </button>
                  ) : null}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold">Phone</span>
                      {receiving ? (
                        // Calls coming in: ringing here, or not, and why (Nov 2026).
                        <span data-phone-receiving={receiving.receiving ? "on" : receiving.problem ? "off" : "connecting"}
                          title={receiving.receiving ? "Calls to the company's number ring here" : receiving.problem ?? "Connecting to Twilio…"}
                          className={cn("flex shrink-0 items-center gap-1 rounded-full py-px text-[0.6rem] font-semibold", receiving.receiving ? "px-0.5" : "px-1.5",
                            receiving.receiving ? "text-emerald-600 dark:text-emerald-400" : receiving.problem ? "bg-amber-500/12 text-amber-600 dark:text-amber-400" : "bg-muted text-muted-foreground")}>
                          <span aria-hidden className={cn("size-1.5 rounded-full", receiving.receiving ? "bg-emerald-500" : receiving.problem ? "bg-amber-500" : "animate-pulse bg-muted-foreground")} />
                          {/* Taking calls: the green dot alone, the words for a screen reader and on hover (Sean, Dec 2026). */}
                          {receiving.receiving ? <span className="sr-only">Taking calls</span> : receiving.problem ? "Not taking calls" : "Connecting…"}
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-[0.66rem] text-muted-foreground" title={line.note} data-phone-line={line.id}>{line.label}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {placed ? (
                    <button type="button" onClick={dock} aria-label="Put the phone back in the corner" title="Back to the corner" data-phone-dock-back
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                      <ArrowDownRight className="size-4" />
                    </button>
                  ) : null}
                  {[["keypad", "Keypad", Grid3x3], ["recent", "Recent", Clock], ["settings", "Settings", Settings]].map(([k, label, Icon]) => (
                    <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} aria-label={label} title={label} data-phone-tab={k}
                      className={cn("rounded-md p-1.5 transition-colors", tab === k ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                      <Icon className="size-4" />
                    </button>
                  ))}
                  {/* Out of the way without closing it (Jen, Dec 2026): a call goes on; not while one rings. */}
                  {!ringing ? (
                    <button type="button" onClick={() => setMini(true)} aria-label="Minimize the phone" title="Minimize" data-phone-minimize
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                      <Minus className="size-4" />
                    </button>
                  ) : null}
                  {/* Closed when no call is on or ringing: it has no button of its own to come back by (Sean, Oct 2026). */}
                  {!active && !ringing ? (
                    <button type="button" onClick={() => setOpen(false)} aria-label="Close the phone" title="Close" data-phone-close
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                      <X className="size-4" />
                    </button>
                  ) : null}
                </div>
              </header>

              {ringing ? (
                // A call coming in: who, and Answer or Decline.
                <div className="flex flex-1 flex-col items-center px-4 pb-8 pt-8 text-center" data-phone-ringing={ringing.test ? "test" : ""} aria-live="assertive">
                  <span className="flex items-center gap-1.5 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-emerald-500">
                    <PhoneIncoming className="size-3.5 animate-pulse" /> Incoming call{ringing.test ? " · test" : ""}
                  </span>
                  <CallerAvatar who={lead} waves="var(--neon-emerald)" className="mt-6" />
                  <div className="mt-4 text-2xl font-semibold tabular-nums" data-phone-caller>{formatDial(ringing.number)}</div>
                  <div className="mt-1 min-h-[1.25rem] text-xs">
                    {lead?.co ? (
                      <Link href={`/leads/${lead.id}`} className="font-medium text-primary hover:underline" data-phone-lead={lead.id}>{lead.co}</Link>
                    ) : checked === searchDigits(ringing.number) && searchDigits(ringing.number) ? (
                      <span className="text-muted-foreground" data-phone-lead="">No lead with this number</span>
                    ) : null}
                    {lead?.contact ? <span className="text-muted-foreground"> · {lead.contact}</span> : null}
                  </div>
                  <div className="mt-auto flex items-start justify-center gap-14 pt-6">
                    <button type="button" onClick={decline} aria-label="Decline the call" data-phone-decline className="group flex flex-col items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <span className="flex size-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-[0_0_18px_-6px_rgb(244_63_94)] transition-transform group-hover:scale-105 group-active:scale-95">
                        <PhoneOff className="size-6" />
                      </span>
                      Decline
                    </button>
                    <button type="button" onClick={answer} aria-label="Answer the call" data-phone-answer className="group flex flex-col items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <span className="flex size-14 animate-pulse items-center justify-center rounded-full bg-emerald-500 text-white shadow-[0_0_18px_-6px_var(--neon-emerald)] transition-transform group-hover:scale-105 group-active:scale-95">
                        <Phone className="size-6" />
                      </span>
                      Answer
                    </button>
                  </div>
                  {ringing.test ? <p className="mt-5 text-[0.66rem] text-muted-foreground">A test: nobody is on the line.</p> : null}
                </div>
              ) : tab === "settings" ? (
                <PhoneSettings wallpaper={wallpaper} onWallpaper={setWallpaper} callBackground={callBackground} onCallBackground={setCallBackground}
                  scale={scale} onScale={setScale} onDone={() => setTab("keypad")} />
              ) : tab === "recent" ? (
                <Recent list={recent} disabled={active} onPick={(r) => { setValue(r.number); setLead(r.leadId ? { id: r.leadId, co: r.co } : null); setChecked(null); setTab("keypad"); }}
                  onCall={(r) => { setValue(r.number); setTab("keypad"); startCall(r.number, r.leadId ? { id: r.leadId, co: r.co } : null); }}
                  onClear={() => { setRecent([]); keepRecent([]); }} />
              ) : (
                <div className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto px-4", active ? "pb-6 pt-6" : "pb-4 pt-3")}>
                  {active ? <CallerAvatar who={who} waves={ringingOut ? "var(--neon-amber)" : null} className="mx-auto mb-3" /> : null}
                  {/* The number, typed or pressed; Enter calls. Clear on its left takes all of it, Backspace on its right a digit. */}
                  <div className="flex items-center gap-1">
                    {!active && value ? (
                      <button type="button" onClick={clear} aria-label="Clear the number" title="Clear" data-phone-clear
                        className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                        <CircleX className="size-5" />
                      </button>
                    ) : null}
                    <input ref={inputRef} data-phone-number value={formatDial(active ? call.number : value)} readOnly={active}
                      onChange={(e) => setValue(dialable(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (active) endCall();
                          else if (value) startCall(value, lead);
                        }
                      }}
                      inputMode="tel" autoComplete="off" placeholder="Enter a number" aria-label="Number to call"
                      className={cn("min-w-0 flex-1 bg-transparent py-1 text-center font-semibold tabular-nums tracking-wide outline-none placeholder:text-base placeholder:font-normal placeholder:text-muted-foreground",
                        formatDial(active ? call.number : value).length > 17 ? "text-xl" : "text-2xl")} />
                    {!active && value ? (
                      <button type="button" onClick={() => setValue((v) => v.slice(0, -1))} aria-label="Delete the last digit" data-phone-backspace
                        className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                        <Delete className="size-5" />
                      </button>
                    ) : null}
                  </div>

                  {/* Whose number it is, and where the call stands. */}
                  <div className="mt-1 min-h-[2.5rem] text-center text-xs" aria-live="polite">
                    {who?.co ? (
                      <Link href={`/leads/${who.id}`} className="font-medium text-primary hover:underline" data-phone-lead={who.id}>{who.co}</Link>
                    ) : !who?.id && searchDigits(dialed) && checked === searchDigits(dialed) ? (
                      <span className="text-muted-foreground" data-phone-lead="">No lead with this number</span>
                    ) : null}
                    {who?.contact ? <span className="text-muted-foreground"> · {who.contact}</span> : null}
                    <div className={cn("mt-0.5 font-medium tabular-nums", ringingOut ? "animate-pulse text-amber-500" : active ? "text-emerald-500" : "text-muted-foreground")}
                      data-phone-status={active ? "active" : "idle"} data-phone-answered={active ? String(!ringingOut) : undefined}>
                      {ringingOut ? "Calling…" : active ? `${callLabel} · ${callClock(now - call.answeredAt)}` : "Ready"}
                    </div>
                    {active && controls.keys && keysSent ? (
                      <div className="mt-0.5 font-semibold tracking-[0.2em] text-foreground tabular-nums" data-phone-keys-sent title="Keys sent on this call">{keysSent}</div>
                    ) : null}
                    {line.id === "twilio" && !active ? <CallerIdPicker value={callerId} onChange={setCallerId} leadId={lead?.id ?? pageLead} /> : null}
                  </div>

                  {active && !controls.keys ? (
                    // During a call: what the line can do; the rest off, saying why.
                    <div className="mt-5 grid grid-cols-4 gap-2" data-phone-controls>
                      {[["mute", "Mute", MicOff, "muted"], ["hold", "Hold", Pause, "held"], ["tones", "Keypad", Grid3x3, "keys"], ["record", "Record", CircleDot, "recording"]].map(([cap, label, Icon, key]) => {
                        const can = line.can[cap];
                        const on = controls[key];
                        return (
                          <button key={cap} type="button" disabled={!can} aria-pressed={can ? on : undefined} data-phone-control={cap}
                            title={can ? label : `${label}: ${line.lacks}`}
                            onClick={() => {
                              setControls((c) => ({ ...c, [key]: !c[key] }));
                              if (cap === "mute") line.setMuted(!on);
                              if (cap === "hold") line.setHeld(!on);
                              // Recording is asked of the line, which says how it went (onRecording, below): pressed
                              // while the call still rings, it starts when they answer (Sean, Nov 2026).
                              if (cap === "record") {
                                Promise.resolve(line.setRecording(!on)).catch((err) => {
                                  setControls((c) => ({ ...c, recording: on }));
                                  toast.error(err?.message || "Recording could not be changed.");
                                });
                              }
                            }}
                            className={cn("flex flex-col items-center gap-1 rounded-xl py-2 text-[0.66rem] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                              on ? (cap === "record" ? "bg-rose-500/15 text-rose-500" : "bg-primary/15 text-primary") : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                            <Icon className={cn("size-5", cap === "record" && on && "animate-pulse")} />
                            {label}
                          </button>
                        );
                      })}
                      {!line.can.record ? (
                        <p className="col-span-4 text-center text-[0.66rem] text-muted-foreground" data-phone-line-note>
                          Mute, hold, keypad tones and recording come with the PanTerra connection.
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="mt-2 grid grid-cols-3 gap-2" data-phone-keypad>
                      {KEYS.map(([k, letters]) => (
                        <button key={k} type="button" onClick={() => press(k)} aria-label={k} data-phone-key={k} disabled={active && !line.can.tones}
                          className="flex h-14 flex-col items-center justify-center rounded-full border border-[var(--panel-border)] bg-background/40 transition-colors hover:border-primary/40 hover:bg-primary/10 active:scale-95 disabled:opacity-40">
                          <span className="text-xl font-semibold leading-none tabular-nums">{k}</span>
                          <span className="mt-0.5 h-3 text-[0.55rem] font-semibold tracking-[0.18em] text-muted-foreground">{letters}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Call, or end the call (at the foot during a call, where a phone has it). */}
                  <div className={cn("flex items-center justify-center gap-4", active ? "mt-auto pt-5" : "mt-3")}>
                    {active ? (
                      <>
                        {/* The keypad open during a call: Hide, beside End (where a phone has it), back to Mute and Record
                            (Dec 2026: once open, the call's other controls were gone until it ended). */}
                        {controls.keys ? <span aria-hidden className="w-16" /> : null}
                        <button type="button" onClick={endCall} aria-label="End the call" data-phone-end
                          title={line.can.hangUp || call.test ? "End the call" : "End: stops the timer here (hang up in your calling app)"}
                          className="flex size-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-[0_0_18px_-6px_rgb(244_63_94)] transition-transform hover:scale-105 active:scale-95">
                          <PhoneOff className="size-6" />
                        </button>
                        {controls.keys ? (
                          <button type="button" onClick={() => setControls((c) => ({ ...c, keys: false }))} data-phone-hide-keypad
                            title="Hide the keypad: back to Mute and Record"
                            className="w-16 rounded-md py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/10">
                            Hide
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <button type="button" onClick={() => startCall(value, lead)} disabled={!telOf(value)} aria-label="Call" data-phone-call
                        className="flex size-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-[0_0_18px_-6px_var(--neon-emerald)] transition-transform hover:scale-105 active:scale-95 disabled:pointer-events-none disabled:opacity-40">
                        <Phone className="size-6" />
                      </button>
                    )}
                  </div>
                  {active && !line.can.hangUp && !call.test && call.dir !== "in" ? (
                    // The call is in the computer's calling app: Lighthouse cannot hang it up there (Sean, Oct 2026).
                    <p className="mt-2 text-center text-[0.66rem] text-muted-foreground" data-phone-hangup-note>
                      Hang up in your calling app too. End here, or calling the next lead, stops the timer and keeps the call under Recent.
                    </p>
                  ) : null}

                  {/* Calls coming in can't ring here: why, where it can be seen (Nov 2026). */}
                  {!active && receiving?.problem ? (
                    <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-center text-[0.66rem] text-amber-600 dark:text-amber-400" data-phone-receiving-problem>
                      Calls to the company&apos;s number can&apos;t ring here: {receiving.problem}
                    </p>
                  ) : null}

                  {/* How a call coming in rings, until a line that takes calls (Twilio) brings real ones. */}
                  {!active && !line.can.receive ? (
                    <div className="mt-3 border-t border-[var(--panel-border)] pt-2 text-center text-[0.66rem] text-muted-foreground">
                      {testIn ? (
                        <span data-phone-test-pending>
                          A test call rings in a few seconds: look at another window to see it on the desktop too.{" "}
                          <button type="button" onClick={cancelTest} className="font-semibold text-primary hover:underline">Cancel</button>
                        </span>
                      ) : (
                        <span>
                          Calls coming in ring in your calling app for now.{" "}
                          <button type="button" onClick={testCall} className="font-semibold text-primary hover:underline" data-phone-test-call>Try a test call</button>
                        </span>
                      )}
                    </div>
                  ) : null}
                </div>
              )}
              <div aria-hidden className="phone-home-bar mt-auto" />
            </div>
          </section>
          </div>
          )}
        </div>
      ) : null}

    </PhoneContext.Provider>
  );
}

/**
 * Who a call is with, as a phone shows a contact (Nov 2026): the lead's initials in its colour, or a
 * person for a number that is nobody's lead. `waves` (a colour): while it rings, waves spread from it.
 */
function CallerAvatar({ who, waves = null, className }) {
  const name = who?.co ?? null;
  return (
    <span className={cn("relative flex size-16 shrink-0 items-center justify-center", className)} data-phone-avatar={name ? initialsOf(name) : ""}>
      {waves ? (
        <span aria-hidden className="absolute inset-0" style={{ "--wave": waves }} data-phone-waves>
          <span className="phone-wave" /><span className="phone-wave" /><span className="phone-wave" />
        </span>
      ) : null}
      <span className={cn("relative flex size-16 items-center justify-center rounded-full text-lg font-semibold text-white shadow-sm", !name && "bg-muted text-muted-foreground")}
        style={name ? { background: colorFor(name) } : undefined}>
        {name ? initialsOf(name) : <UserRound className="size-7" />}
      </span>
    </span>
  );
}

/** The calls made and taken lately in this browser: who, which way, when, how long; one picked fills the keypad, the button calls back. */
/**
 * The phone's settings: its wallpaper, picked from swatches (it changes behind them as one is picked),
 * what plays behind a call (the one picked playing in its swatch), and its ringtone (Sean, Nov 2026),
 * heard as it is picked. All kept on this computer.
 */
function PhoneSettings({ wallpaper, onWallpaper, callBackground, onCallBackground, scale = 1, onScale, onDone }) {
  const [ringtone, setRingtone] = useState("classic");
  const [playing, setPlaying] = useState(null);
  const [muted, setMuted] = useState(false);
  const stopPreview = useRef(null);
  useEffect(() => {
    setRingtone(readRingtone());
    setMuted(!soundOn());
    return () => stopPreview.current?.();
  }, []);
  const preview = (k) => {
    stopPreview.current?.();
    stopPreview.current = null;
    if (playing === k) return setPlaying(null);
    const stop = previewRingtone(k);
    stopPreview.current = stop;
    setPlaying(k);
    setTimeout(() => setPlaying((p) => (p === k ? null : p)), RINGTONES.find(([key]) => key === k)?.[2] ?? 4000);
  };
  const pick = (k) => {
    setRingtone(k);
    keepRingtone(k);
    if (playing !== k) preview(k);
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" data-phone-settings>
      {/* How big the phone is (Jen, Dec 2026), from 60% to full size; minimize it from its bar too. */}
      <div className="flex items-center justify-between text-[0.66rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">
        <span>Phone size</span>
        <span className="tabular-nums tracking-normal">{Math.round(scale * 100)}%</span>
      </div>
      <input type="range" min={SIZE_MIN} max={1} step={0.05} value={scale} onChange={(e) => onScale?.(Number(e.target.value))}
        aria-label="Phone size" className="mt-2 w-full accent-[var(--primary)]" data-phone-size-range />
      <p className="mt-1 text-[0.66rem] text-muted-foreground">Or press − at the top to minimize it to a small bar while you work.</p>

      <div className="mt-6 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">Wallpaper</div>
      <div role="radiogroup" aria-label="Wallpaper" className="mt-3 grid grid-cols-3 gap-3">
        {WALLPAPERS.map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={wallpaper === k} onClick={() => onWallpaper(k)} data-wallpaper-pick={k}
            className="group flex flex-col items-center gap-1.5 text-[0.7rem] font-medium">
            <span data-wallpaper={k}
              className={cn("wallpaper-swatch h-20 w-full rounded-2xl border transition-transform group-hover:scale-[1.03] group-active:scale-95",
                wallpaper === k ? "border-primary ring-2 ring-primary/50" : "border-[var(--panel-border)]")} />
            <span className={wallpaper === k ? "text-primary" : "text-muted-foreground"}>{label}</span>
          </button>
        ))}
      </div>

      <div className="mt-6 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">During a call</div>
      <div role="radiogroup" aria-label="During a call" className="mt-3 grid grid-cols-3 gap-2.5">
        {CALL_BACKGROUNDS.map(([k, label]) => {
          const on = callBackground === k;
          const film = CALL_FILMS.includes(k);
          return (
            <button key={k} type="button" role="radio" aria-checked={on} onClick={() => onCallBackground(k)} data-call-background-pick={k}
              className="group flex flex-col items-center gap-1 text-[0.62rem] font-medium">
              <span className={cn("relative h-24 w-full overflow-hidden rounded-xl border transition-transform group-hover:scale-[1.04] group-active:scale-95",
                on ? "border-primary ring-2 ring-primary/50" : "border-[var(--panel-border)]")}>
                {film ? (
                  // The one picked plays; the rest are a still of it.
                  <CallScene scene={k} playing={on} className="size-full" />
                ) : k === "light" ? (
                  <span className="phone-call-backdrop" data-mood="calling" style={{ zIndex: 0, opacity: 0.9 }}><span /><span /><span /></span>
                ) : (
                  <span className="flex size-full items-center justify-center bg-background/60 text-muted-foreground">—</span>
                )}
              </span>
              <span className={cn("w-full truncate text-center", on ? "text-primary" : "text-muted-foreground")}>{label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-6 text-[0.66rem] font-bold uppercase tracking-[0.16em] text-muted-foreground">Ringtone</div>
      <div role="radiogroup" aria-label="Ringtone" className="mt-2 space-y-1">
        {RINGTONES.map(([k, label]) => (
          <div key={k} className={cn("flex items-center gap-1 rounded-xl border transition-colors",
            ringtone === k ? "border-primary/50 bg-primary/10" : "border-transparent hover:bg-background/40")}>
            <button type="button" role="radio" aria-checked={ringtone === k} onClick={() => pick(k)} data-ringtone-pick={k}
              className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-sm">
              <span aria-hidden className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border",
                ringtone === k ? "border-primary" : "border-muted-foreground/50")}>
                {ringtone === k ? <span className="size-2 rounded-full bg-primary" /> : null}
              </span>
              <span className={cn("truncate", ringtone === k && "font-medium text-primary")}>{label}</span>
            </button>
            <button type="button" onClick={() => preview(k)} aria-label={playing === k ? `Stop ${label}` : `Play ${label}`} data-ringtone-play={k}
              className="mr-1.5 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-primary/15 hover:text-primary">
              {playing === k ? <Square className="size-3.5" /> : <Play className="size-3.5" />}
            </button>
          </div>
        ))}
      </div>
      {muted ? (
        <p className="mt-2 text-[0.66rem] text-amber-600 dark:text-amber-400" data-ringtone-muted>
          Notification sounds are off (in the bell), so calls ring without a sound. Turn them on there to hear it.
        </p>
      ) : null}

      <button type="button" onClick={onDone} data-phone-settings-done
        className="mt-5 w-full rounded-full border border-[var(--panel-border)] bg-background/50 py-2 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-primary/10">
        Done
      </button>
    </div>
  );
}

/** The calls made and taken, newest first, each to call back; cleared on asking twice (Nov 2026). */
function Recent({ list, disabled, onPick, onCall, onClear }) {
  const [clearing, setClearing] = useState(false);
  if (!list.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-8 text-center" data-phone-recent>
        <span className="mb-1 flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Clock className="size-5" /></span>
        <p className="text-sm font-medium">No calls yet</p>
        <p className="text-xs text-muted-foreground">The calls you make and take show here, to call back in one tap.</p>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--panel-border)] px-4 py-2 text-xs" data-phone-recent-head>
      {clearing ? (
        <>
          <span className="font-medium">Clear all {list.length} calls?</span>
          <span className="flex gap-3">
            <button type="button" onClick={() => setClearing(false)} className="font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
            <button type="button" onClick={() => { setClearing(false); onClear(); }} className="font-semibold text-rose-500 hover:opacity-75" data-phone-recent-clear-yes>Clear</button>
          </span>
        </>
      ) : (
        <>
          <span className="text-muted-foreground">{list.length} recent call{list.length === 1 ? "" : "s"}</span>
          <button type="button" onClick={() => setClearing(true)} className="font-semibold text-primary hover:opacity-75" data-phone-recent-clear>Clear history</button>
        </>
      )}
    </div>
    <ul className="min-h-0 flex-1 divide-y divide-[var(--panel-border)] overflow-y-auto" data-phone-recent>
      {list.map((r) => {
        const missed = r.missed || r.declined;
        const Icon = missed ? PhoneMissed : r.dir === "in" ? PhoneIncoming : PhoneOutgoing;
        return (
          <li key={`${r.at}-${r.number}`} className="flex items-center gap-2 px-4 py-2.5" data-phone-recent-row data-dir={r.dir ?? "out"} data-outcome={r.missed ? "missed" : r.declined ? "declined" : "talked"}>
            <Icon className={cn("size-4 shrink-0", missed ? "text-rose-500" : "text-muted-foreground")} aria-hidden />
            <button type="button" onClick={() => onPick(r)} className="min-w-0 flex-1 text-left">
              {/* Who, and how it went (always seen, at the right); then the number and when. */}
              <div className="flex items-baseline gap-2">
                <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", missed && "text-rose-500")}>{r.co ?? formatDial(r.number)}</span>
                <span className={cn("shrink-0 text-[0.7rem] tabular-nums", missed ? "font-medium text-rose-500" : "text-muted-foreground")} data-phone-recent-outcome>
                  {r.missed ? "Missed" : r.declined ? "Declined" : r.noAnswer ? "No answer" : callClock(r.ms)}
                </span>
              </div>
              <div className="truncate text-[0.7rem] text-muted-foreground tabular-nums">
                {r.co ? `${formatDial(r.number)} · ` : ""}
                {new Date(r.at).toLocaleString("en-US", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}
                {r.test ? " · test" : ""}
              </div>
            </button>
            <button type="button" onClick={() => onCall(r)} disabled={disabled} aria-label={`Call ${r.co ?? formatDial(r.number)}`}
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white transition-transform hover:scale-105 disabled:opacity-40">
              <Phone className="size-4" />
            </button>
          </li>
        );
      })}
    </ul>
    </div>
  );
}
