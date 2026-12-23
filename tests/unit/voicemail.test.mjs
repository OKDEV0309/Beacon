#!/usr/bin/env node
/** Unit tests for a voicemail's notification, read back for its card: who, how long, the recording, the lead, the transcript. */
import { callRecordingOf, notificationText, recordingOf, voicemailOf } from "../../src/features/notifications/voicemail.js";

let failures = 0;
const check = (label, cond, detail = "") => {
  if (cond) console.log(`✓ ${label}`);
  else { console.error(`✗ ${label}${detail ? ` — ${detail}` : ""}`); failures++; }
};

const SID = "RE2cc368aeafc1b5066c7f427b2df079b0";
const listen = `Listen: https://beacon-rosy-eta.vercel.app/api/phone/recordings/${SID}`;

const plain = voicemailOf({ title: "Voicemail from (657) 297-0941", body: `0:06 long\n${listen}` });
check("one as Lighthouse writes it today: who, the recording, how long", plain?.from === "(657) 297-0941" && plain.recordingSid === SID && plain.seconds === 6 && plain.lead === null && plain.transcript === null, JSON.stringify(plain));

const full = voicemailOf({ title: "Voicemail from (480) 555-0101", body: `Delta Door · Dana Reyes\n1:02:03 long\n${listen}\nTranscript: Hi, it's Dana.\nCall me back.` });
check("…with its lead, an hour's length, and its transcript over two lines",
  full?.lead === "Delta Door · Dana Reyes" && full.seconds === 3723 && full.transcript === "Hi, it's Dana.\nCall me back.", JSON.stringify(full));

check("not a voicemail: another notice, or one with no recording", voicemailOf({ title: "Account notice", body: listen }) === null &&
  voicemailOf({ title: "Voicemail from (480) 555-0101", body: "0:06 long" }) === null && voicemailOf(null) === null);

const shown = notificationText({ title: "Voicemail from (510) 831-0107", body: `0:06 long\n${listen}` });
check("it reads as the call missed, without the recording's address", shown.title === "You missed a call from (510) 831-0107" && shown.body === "Left a voicemail · 0:06", JSON.stringify(shown));
check("…naming the lead when it is one's", notificationText({ title: "Voicemail from (480) 555-0101", body: `Delta Door · Dana Reyes\n1:15 long\n${listen}` }).body === "Left a voicemail · 1:15 · Delta Door · Dana Reyes");
check("any other notification reads as it is", JSON.stringify(notificationText({ title: "New lead", body: "Delta Door" })) === JSON.stringify({ title: "New lead", body: "Delta Door" }));

// The general voicemail's (Sean, Dec 2026: shown as a plain notice, its link went to beacon-rosy's sign-in).
const general = { title: "General voicemail from +1 (920) 555-0142", body: `Delta Door · Dana Reyes\n0:29 long\n${listen}` };
const g = voicemailOf(general);
check("a general voicemail is a voicemail too: who, the recording, how long, the lead, which box",
  g?.from === "+1 (920) 555-0142" && g.recordingSid === SID && g.seconds === 29 && g.lead === "Delta Door · Dana Reyes" && g.general === true && plain.general === false, JSON.stringify(g));
const gShown = notificationText(general);
check("…read as the call missed, saying it was the general voicemail, without the link",
  gShown.title === "You missed a call from +1 (920) 555-0142" && gShown.body === "Left a general voicemail · 0:29 · Delta Door · Dana Reyes", JSON.stringify(gShown));
check("…and not taken for a recorded call", recordingOf(general)?.kind === "voicemail" && callRecordingOf(general) === null);

// Forwarded in Lighthouse (Sean, Dec 2026): who passed it on and their note, before the transcript, which stays its own.
const fwd = { title: "Voicemail from (602) 555-0144", body: `Delta Door · Dana Reyes\n0:42 long\n${listen}\nForwarded by Sean Fitzgerald: Can you call: them back today?\nTranscript: Hi, it's Dana.` };
const f = voicemailOf(fwd);
check("a forwarded voicemail: who forwarded it and their note (a colon in it kept)", f?.forwarded?.by === "Sean Fitzgerald" && f.forwarded.note === "Can you call: them back today?", JSON.stringify(f?.forwarded));
check("…the lead, the length and the transcript as they were", f?.lead === "Delta Door · Dana Reyes" && f.seconds === 42 && f.transcript === "Hi, it's Dana.", JSON.stringify(f));
const fShown = notificationText(fwd);
check("…read as theirs, with the note", fShown.title === "Sean Fitzgerald forwarded a voicemail from (602) 555-0144" && fShown.body === "“Can you call: them back today?” · 0:42 · Delta Door · Dana Reyes", JSON.stringify(fShown));
const bare = voicemailOf({ title: "General voicemail from (602) 555-0144", body: `0:09 long\n${listen}\nForwarded by Mike Preston` });
check("…with no note, and no lead: the forward line isn't taken for the lead", bare?.forwarded?.by === "Mike Preston" && bare.forwarded.note === null && bare.lead === null && bare.general === true, JSON.stringify(bare));
check("not forwarded: none", voicemailOf({ title: "Voicemail from (602) 555-0144", body: `0:09 long\n${listen}` })?.forwarded === null);

// A call recorded with the phone's Record button (Nov 2026), told to whoever recorded it.
const rec = { title: "Recorded call with (510) 831-0107", body: `Delta Door · Dana Reyes\n0:42 long\n${listen}` };
const r = callRecordingOf(rec);
check("a recorded call: the other number, the recording, how long, the lead", r?.from === "(510) 831-0107" && r.recordingSid === SID && r.seconds === 42 && r.lead === "Delta Door · Dana Reyes", JSON.stringify(r));
check("…not a voicemail, and a voicemail not a recorded call", voicemailOf(rec) === null && callRecordingOf({ title: "Voicemail from (657) 297-0941", body: `0:06 long\n${listen}` }) === null);
check("either, saying which", recordingOf(rec)?.kind === "recording" && recordingOf({ title: "Voicemail from (657) 297-0941", body: `0:06 long\n${listen}` })?.kind === "voicemail" && recordingOf({ title: "New lead", body: "x" }) === null);
const recShown = notificationText(rec);
check("it reads as the call recorded, without the recording's address", recShown.title === "Your call with (510) 831-0107 was recorded" && recShown.body === "Recording ready to play · 0:42 · Delta Door · Dana Reyes", JSON.stringify(recShown));
check("…a number with no lead", notificationText({ title: "Recorded call with (657) 297-0941", body: `0:05 long\n${listen}` }).body === "Recording ready to play · 0:05");

console.log(failures ? `\n${failures} voicemail check(s) failed.\n` : "\nAll voicemail checks passed.\n");
process.exit(failures ? 1 : 0);
