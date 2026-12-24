"use client";

// The Twilio line (Nov 2026): calls made and taken in the browser itself,
// through Twilio Voice, with the computer's microphone and speakers. The same
// shape as the device line (lines.js), with everything switched on but hold.
// Calls out go through the TwiML App to app/api/twilio/voice, which dials the
// number from the Twilio number; calls to that number ring every browser with
// the phone open. Only when the server has Twilio's keys: until then
// createTwilioLine() gives null and the phone keeps the device line.

import { toast } from "sonner";
import { callRecorder } from "@/features/phone/call-recorder";
import { createClient } from "@/lib/supabase/client";

// How often a registered phone says it can take calls (the voice webhook rings those seen in the last 12 minutes).
const HERE_MS = 4 * 60_000;

// What the server says with each token: whether every call is recorded (Settings, Nov 2026).
const settings = { recordAll: false };

/** This browser's calling token from the server, or null when Twilio is not set up (or not for this person). */
async function fetchToken() {
  const res = await fetch("/api/phone/token", { cache: "no-store" });
  if (!res.ok) return null;
  const data = await res.json();
  settings.recordAll = data?.recordAll === true;
  return data?.token ?? null;
}

/** Start or stop recording a call (app/api/phone/recording); rejects with why it could not, and the HTTP status. */
async function postRecording(callSid, on, { auto = false } = {}) {
  const res = await fetch("/api/phone/recording", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ callSid, on: Boolean(on), auto: Boolean(auto) }),
  });
  if (res.ok) return;
  const err = new Error((await res.json().catch(() => null))?.error || "Recording could not be changed.");
  err.status = res.status;
  throw err;
}

// What a failed call says, by Twilio's error code; anything else, Twilio's own words.
const MICROPHONE = [31208, 31401, 31402, 53405];
// A token Twilio will not take: the server's Twilio keys are wrong (or for another account).
const KEYS_WRONG = [20101, 20102, 20103, 20105, 20106, 20107, 31202, 31203, 31204, 31205, 31206, 31207];
const sayWhy = (err) =>
  MICROPHONE.includes(err?.code)
    ? "The phone needs your microphone: allow it for Lighthouse in the browser's address bar, then call again."
    : KEYS_WRONG.includes(err?.code)
      ? "Twilio did not accept Lighthouse's calling keys: an administrator needs to run the Twilio setup again."
      : err?.message || "The call could not go through.";

// Why this browser can't take calls coming in: Twilio would not register it. With Twilio's own code and words,
// so whoever sees it can say what it was.
const whyNotReceiving = (err) => {
  const detail = [err?.code, err?.description || err?.message || err?.name].filter(Boolean).join(" ");
  if (KEYS_WRONG.includes(err?.code)) return `Twilio did not accept Lighthouse's calling keys: an administrator needs to run the Twilio setup again (${detail}).`;
  if ([31000, 31005, 31009, 53000, 53001].includes(err?.code) || /network|websocket|transport|timed? ?out/i.test(detail)) {
    return `this computer can't reach Twilio; a firewall, VPN or ad blocker may be in the way${detail ? ` (${detail})` : ""}.`;
  }
  return `Twilio would not connect${detail ? ` (${detail})` : ""}.`;
};

/**
 * The Twilio line, ready to call and to ring; null when the server has no
 * Twilio keys. `destroy()` lets go of it (the phone leaving the page).
 */
export async function createTwilioLine() {
  const token = await fetchToken();
  if (!token) return null;
  // Loaded only here, so the browsers of people without the line never fetch it.
  const { Device } = await import("@twilio/voice-sdk");
  const device = new Device(token, {
    closeProtection: "A call is on: leaving Lighthouse will hang it up.",
    // PCMU first (Twilio's own default): the phone network's codec, whose keypad tones (telephone-event at 8 kHz)
    // every office menu hears; with Opus first, a menu's "press 1" went unheard (Nov 2026).
    codecPreferences: ["pcmu", "opus"],
    tokenRefreshMs: 60_000,
    logLevel: "error",
  });
  // The phone rings with its own tone (incoming.js).
  device.audio?.incoming(false);

  let current = null; // the call on: { id, call, hungUp, rec }; call is null while it is still being placed
  const ringing = new Map(); // calls coming in, not yet answered: id (Twilio's CallSid) → Call
  const onRing = new Set();
  const onEnd = new Set();
  const onAnswer = new Set();
  const onStatus = new Set();
  const onRec = new Set();
  // Each call's recording (call-recorder.js): from Record, or by itself with "Record every call" on.
  const recorder = (id) => callRecorder({
    post: postRecording,
    auto: settings.recordAll,
    tell: (state) => onRec.forEach((h) => h({ id, ...state })),
  });

  // Whether calls coming in can ring this browser: { receiving, problem }. Only a browser registered with
  // Twilio is rung; once it is, this person is counted in (phone_presence), and again every few minutes while it
  // stays registered: straight with the database (phone_here(), 20270531100000; Dec 2026, the hosting plan's CPU), or
  // through the server where that isn't there yet.
  let status = { receiving: false, problem: null };
  const setStatus = (next) => {
    status = next;
    onStatus.forEach((h) => h(status));
  };
  const supabase = createClient();
  let direct = true;
  const sayHere = async () => {
    if (direct) {
      const { error } = await supabase.rpc("phone_here");
      if (!error) return;
      if (error.code !== "PGRST202") throw new Error(error.message);
      direct = false; // not on this database yet
    }
    const r = await fetch("/api/phone/token", { method: "POST" });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `HTTP ${r.status}`);
  };
  let hereTimer = null;
  const present = () => {
    clearInterval(hereTimer);
    hereTimer = setInterval(() => {
      if (device.state === "registered") sayHere().catch(() => {});
    }, HERE_MS);
    return sayHere().then(
      () => setStatus({ receiving: true, problem: null }),
      (err) => setStatus({ receiving: false, problem: err.message || "Calls in could not be turned on for you." })
    );
  };

  // A call over, hung up at the other end, cancelled while ringing, or failed: the phone is told once.
  const ended = (id) => {
    const known = current?.id === id || ringing.has(id);
    if (current?.id === id) {
      current.rec.end();
      current = null;
    }
    ringing.delete(id);
    if (known) onEnd.forEach((h) => h({ id }));
  };
  const watch = (call, id) => {
    let answered = false;
    // Answered at the other end (calls out are bridged only then: answerOnBridge), or here.
    call.on("accept", () => {
      answered = true;
      onAnswer.forEach((h) => h({ id }));
      // Connected: a recording asked for while it rang (or every call's) starts now.
      if (current?.id === id) current.rec.answered(call.parameters?.CallSid);
    });
    for (const e of ["disconnect", "cancel", "reject"]) call.on(e, () => ended(id));
    call.on("error", (err) => {
      // Twilio hangs up a call out that is busy or not answered, and the browser hears it as a gateway error.
      if (err?.code === 31005 && !answered) toast("The call ended before it was answered: the number was busy or nobody picked up.");
      else toast.error(sayWhy(err));
      ended(id);
    });
  };

  // A new token shortly before the last runs out; still registered, still counted in.
  const renew = () =>
    fetchToken().then((t) => {
      if (!t) return;
      device.updateToken(t);
      if (device.state === "registered") present();
    }, () => {});
  device.on("tokenWillExpire", renew);
  device.on("registered", present);
  device.on("unregistered", () => setStatus({ receiving: false, problem: status.problem ?? "Twilio disconnected this browser; it reconnects by itself, or reload the page." }));
  device.on("error", (err) => {
    // An expired token (the computer asleep past its refresh): a new one, and on.
    if (err?.code === 20104) renew();
    else {
      console.warn("[phone] Twilio:", err?.code, err?.message);
      if (device.state !== "registered") setStatus({ receiving: false, problem: whyNotReceiving(err) });
    }
  });
  device.on("incoming", (call) => {
    if (current) return; // one call at a time: it rings the others, then voicemail
    const id = call.parameters.CallSid;
    ringing.set(id, call);
    watch(call, id);
    // The lead the caller is likely about, as the server rang it (leadForCaller; Sean, Dec 2026).
    const leadId = Number(call.customParameters?.get?.("leadId")) || null;
    const lead = leadId ? { id: leadId, co: String(call.customParameters.get("leadName") ?? "") || null } : null;
    onRing.forEach((h) => h({ id, number: call.parameters.From, lead }));
  });
  // Registered, it rings for calls coming in; calls out work without it.
  device.register().catch((err) => {
    console.warn("[phone] Twilio registration:", err?.code, err?.message ?? err);
    setStatus({ receiving: false, problem: whyNotReceiving(err) });
  });

  return {
    id: "twilio",
    label: "Lighthouse phone",
    note: "Calls go out from this browser (your microphone and speakers, or a headset), from the local number for the project's area code unless you pick another.",
    lacks: "not on this line",
    can: { mute: true, hold: false, tones: true, record: true, receive: true, hangUp: true, answered: true },

    /**
     * Call a tel: link's number; returns the call's id, which onEnded names when it ends. `leadId`: the
     * lead it is made from, kept with the call so its recording is on that lead alone (Sean, Nov 2026).
     */
    call(tel, { leadId = null, callerId = null, areaLeadId = null } = {}) {
      const id = `out-${Date.now().toString(36)}`;
      const entry = { id, call: null, hungUp: false, rec: recorder(id) };
      current = entry;
      // The caller ID picked in the phone (Nov 2026); without one the server picks the project's local line.
      // `areaLeadId`: the lead sheet open when the number is on no lead (Sean, Dec 2026: a test call to his own cell from a
      // WI lead went out from the company number), only to pick the caller ID by: the call isn't kept with that lead.
      device.connect({ params: { To: tel, ...(leadId ? { Lead: String(leadId) } : {}), ...(callerId ? { CallerId: callerId } : {}),
        ...(!leadId && areaLeadId ? { AreaLead: String(areaLeadId) } : {}) } }).then(
        (call) => {
          // Ended here before it had connected: hang it up now.
          if (entry.hungUp) return call.disconnect();
          entry.call = call;
          watch(call, id);
        },
        (err) => {
          toast.error(sayWhy(err));
          ended(id);
        }
      );
      return id;
    },
    hangUp() {
      const entry = current;
      current = null; // ended here: the phone has already put it under Recent
      if (!entry) return;
      entry.rec.end();
      entry.hungUp = true;
      entry.call?.disconnect();
    },
    setMuted(on) {
      current?.call?.mute(Boolean(on));
    },
    setHeld() {},
    tone(key) {
      current?.call?.sendDigits(String(key));
    },
    /**
     * Start or stop recording the call. Pressed while it still rings, kept until it is answered.
     * How it goes is told to onRecording; rejects only when there is no call.
     */
    async setRecording(on) {
      if (!current) throw new Error("There is no call to record.");
      return current.rec.set(on);
    },
    /** The call's recording as it changes: handler({ id, on, pending, auto, error }). */
    onRecording(handler) {
      onRec.add(handler);
      return () => onRec.delete(handler);
    },
    onIncoming(handler) {
      onRing.add(handler);
      return () => onRing.delete(handler);
    },
    onEnded(handler) {
      onEnd.add(handler);
      return () => onEnd.delete(handler);
    },
    onAnswered(handler) {
      onAnswer.add(handler);
      return () => onAnswer.delete(handler);
    },
    /** Whether calls coming in ring here, now and as it changes: handler({ receiving, problem }). */
    onStatus(handler) {
      onStatus.add(handler);
      handler(status);
      return () => onStatus.delete(handler);
    },
    answer(id) {
      const call = ringing.get(id);
      if (!call) return;
      ringing.delete(id);
      current = { id, call, hungUp: false, rec: recorder(id) };
      call.accept();
    },
    decline(id) {
      const call = ringing.get(id);
      ringing.delete(id);
      call?.reject();
    },
    destroy() {
      clearInterval(hereTimer);
      onRing.clear();
      onEnd.clear();
      onAnswer.clear();
      onStatus.clear();
      onRec.clear();
      device.destroy();
    },
  };
}
