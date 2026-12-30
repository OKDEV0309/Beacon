/**
 * The files a prospect's email reply carried, kept with the lead (Sean, Dec 2026: "If a prospect replies to our
 * request for dec sheets email with PDF files or other policy files, how will we get them?"): each is read from
 * Resend and put with the lead's Policy Files (lead/<lead>/email-<Resend's id for the reply>/…, a documents row each),
 * so it shows
 * on the lead's Files tab and under the reply on its Emails tab, and goes to the client with the lead as any
 * policy file does. A small picture inside the email itself (a signature's logo) is left out.
 */

import "server-only";
import { FILES_BUCKET } from "@/features/leads/files";
import { receivedAttachments } from "@/lib/server/inbound-email";

const MAX_FILE = 25 * 1024 * 1024; // the lead-files bucket's own limit
const MAX_FILES = 15;
const SMALL_INLINE = 30 * 1024; // a signature's logo or social icons, not a dec page pasted in

const safe = (name) => name.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(-120) || "file";

/**
 * Where a reply's files are kept: lead/<lead>/email-<Resend's id for it>/… (its lead_emails.resend_id), as they are
 * kept before the reply is; that id from one of its paths, or null.
 */
export const replyFolder = (leadId, emailId) => `lead/${leadId}/email-${emailId}/`;
export const replyKeyOf = (path) => /^lead\/\d+\/email-([A-Za-z0-9_-]{1,100})\//.exec(String(path ?? ""))?.[1] ?? null;

/**
 * Keep the files of the reply Resend has as `emailId` (`listed`: the attachments its email lists, which say which
 * are inline) with the lead. → { kept: [{ id, name, content, contentType }], skipped: [{ name, why }] }.
 */
export async function keepReplyFiles(admin, { leadId, emailId, listed = [] }) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(emailId ?? ""))) return { kept: [], skipped: [] };
  const inline = new Map((listed ?? []).filter((a) => a?.content_disposition === "inline" || a?.content_id).map((a) => [a.id, a]));
  const files = (await receivedAttachments(emailId))
    .filter((a) => a?.download_url && !(inline.has(a.id) && Number(a.size ?? inline.get(a.id)?.size) <= SMALL_INLINE))
    .slice(0, MAX_FILES);
  const kept = [];
  const skipped = [];
  let n = 0;
  for (const a of files) {
    const name = String(a.filename || "file").trim().slice(0, 200) || "file";
    if (Number(a.size) > MAX_FILE) {
      skipped.push({ name, why: "over 25 MB" });
      continue;
    }
    try {
      const res = await fetch(a.download_url, { cache: "no-store" });
      if (!res.ok) throw new Error(`download ${res.status}`);
      const content = Buffer.from(await res.arrayBuffer());
      if (content.length > MAX_FILE) {
        skipped.push({ name, why: "over 25 MB" });
        continue;
      }
      n += 1;
      const path = `${replyFolder(leadId, emailId)}${n}-${safe(name)}`;
      const contentType = a.content_type || "application/octet-stream";
      const { error: putError } = await admin.storage.from(FILES_BUCKET).upload(path, content, { contentType, upsert: true });
      if (putError) {
        // The bucket takes PDFs, pictures, Word, Excel, text and emails; anything else (a .zip) is left in the email.
        skipped.push({ name, why: /mime|type/i.test(putError.message ?? "") ? "a kind of file Lighthouse doesn't keep" : "couldn't be kept" });
        console.error("[inbound email] keeping a file", name, putError.message);
        continue;
      }
      const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toUpperCase() ?? null;
      const { data: doc, error: docError } = await admin.from("documents")
        .insert({ name, file_type: ext, size_bytes: content.length, storage_path: path, lead_id: leadId })
        .select("id").single();
      if (docError) {
        await admin.storage.from(FILES_BUCKET).remove([path]);
        skipped.push({ name, why: "couldn't be kept" });
        console.error("[inbound email] recording a file", name, docError.message);
        continue;
      }
      kept.push({ id: doc.id, name, content, contentType, path });
    } catch (err) {
      skipped.push({ name, why: "couldn't be kept" });
      console.error("[inbound email] reading a file", name, err?.message ?? err);
    }
  }
  return { kept, skipped };
}

/** Take back files kept for a reply that wasn't kept after all (Resend trying again, or an error). */
export async function dropReplyFiles(admin, kept) {
  const { error: docError } = await admin.from("documents").delete().in("id", kept.map((f) => f.id));
  if (docError) console.error("[inbound email] taking back its files", docError.message);
  const { error: putError } = await admin.storage.from(FILES_BUCKET).remove(kept.map((f) => f.path));
  if (putError) console.error("[inbound email] taking back its files' bytes", putError.message);
}
