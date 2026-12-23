// A voicemail left on the phone's Twilio number, as its notification carries it (Nov 2026): the title
// "Voicemail from (602) 555-0144" ("General voicemail from …" for the general box), and a body of lines
// (app/api/twilio/voice, tellOfVoicemail):
//   the lead's name and contact, when the number is a lead's
//   "0:42 long"
//   "Listen: https://…/api/phone/recordings/RE…"
//   "Transcript: …", once Twilio has transcribed it
// Pure, so the notification page and the tests share it.

// A call recorded with the phone's Record button (Nov 2026), told to the person who recorded it
// (app/api/twilio/voice, step=recorded), the same way: the title "Recorded call with (510) 831-0107",
// and a body of the lead's line, the length and the Listen line.
const RECORDED = /^Recorded call with (.+)$/;

// The general box's too (Sean, Dec 2026: read as a plain notice, its Listen link went to the webhook's own address,
// beacon-rosy, where nobody is signed in, instead of playing here).
const VOICEMAIL = /^(General )?Voicemail from (.+)$/i;

/**
 * The voicemail in a notification, or null when it is not one: { from, recordingSid, seconds, lead, transcript,
 * general, forwarded } (`general`: left in the general voicemail; `forwarded`: { by, note } when someone passed it
 * on, Dec 2026: a line "Forwarded by <name>[: note]" before the transcript).
 */
export function voicemailOf(n) {
  const v = heard(n, VOICEMAIL);
  return v ? { ...v, general: Boolean(VOICEMAIL.exec(String(n.title))[1]) } : null;
}

/** A recorded call in a notification, or null: { from (the other number), recordingSid, seconds, lead }. */
export function callRecordingOf(n) {
  return heard(n, RECORDED);
}

/** Either, with which it is: { kind: "voicemail" | "recording", ... }, or null. */
export function recordingOf(n) {
  const v = voicemailOf(n);
  if (v) return { kind: "voicemail", ...v };
  const r = callRecordingOf(n);
  return r ? { kind: "recording", ...r } : null;
}

function heard(n, titled) {
  const title = String(n?.title ?? "");
  const body = String(n?.body ?? "");
  const from = titled.exec(title)?.at(-1); // the last group: the number
  const recordingSid = /\/api\/phone\/recordings\/(RE[0-9a-f]{32})\b/i.exec(body)?.[1];
  if (!from || !recordingSid) return null;
  const lines = body.split("\n");
  const length = /^(?:(\d+):)?(\d+):(\d{2}) long$/.exec(lines.find((l) => / long$/.test(l)) ?? "");
  const seconds = length ? Number(length[1] ?? 0) * 3600 + Number(length[2]) * 60 + Number(length[3]) : 0;
  const transcriptAt = lines.findIndex((l) => l.startsWith("Transcript: "));
  const transcript = transcriptAt >= 0 ? lines.slice(transcriptAt).join("\n").slice("Transcript: ".length).trim() || null : null;
  // The lead's line comes first, before the length, when there is one.
  const lead = lines[0] && !/ long$|^Listen: |^Transcript: |^Forwarded by /.test(lines[0]) ? lines[0] : null;
  const fwd = /^Forwarded by (.+?)(?:: (.*))?$/.exec(lines.slice(0, transcriptAt >= 0 ? transcriptAt : undefined).find((l) => l.startsWith("Forwarded by ")) ?? "");
  const forwarded = fwd ? { by: fwd[1].trim(), note: fwd[2]?.trim() || null } : null;
  return { from, recordingSid, seconds, lead, transcript, forwarded };
}

/**
 * How a notification reads wherever it is shown (the pop-up, the bell, the inbox, the desktop): its
 * title and body; a voicemail as the call missed (Nov 2026), not its recording's address:
 * "You missed a call from (510) 831-0107", "Left a voicemail · 0:06 · Delta Door · Dana Reyes"; a
 * recorded call as "Your call with (510) 831-0107 was recorded", "Recording ready to play · 0:42".
 */
export function notificationText(n) {
  const v = recordingOf(n);
  if (!v) return { title: n?.title ?? "", body: n?.body ?? null };
  const length = v.seconds ? `${Math.floor(v.seconds / 60)}:${String(v.seconds % 60).padStart(2, "0")}` : null;
  if (v.kind === "recording") {
    return { title: `Your call with ${v.from} was recorded`, body: ["Recording ready to play", length, v.lead].filter(Boolean).join(" · ") };
  }
  // Passed on by someone (Dec 2026): theirs, with their note.
  if (v.forwarded) {
    return {
      title: `${v.forwarded.by} forwarded a voicemail from ${v.from}`,
      body: [v.forwarded.note ? `“${v.forwarded.note}”` : null, length, v.lead].filter(Boolean).join(" · ") || null,
    };
  }
  return {
    title: `You missed a call from ${v.from}`,
    body: [v.general ? "Left a general voicemail" : "Left a voicemail", length, v.lead].filter(Boolean).join(" · "),
  };
}
