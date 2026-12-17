"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, FileText, Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

/**
 * Files in chat (Sean, Dec 2026: "a group chat to Jen & David … with a short screen recording"): a picture, a PDF, a
 * document or a short video, 50 MB at most; kept private in storage ('chat-files', under files/<the sender's login>/),
 * seen by the people in the conversation from a short-lived link (supabase/migrations/20270425100000_chat_files.sql).
 */
const BUCKET = "chat-files";
export const MAX_FILE_MB = 50;
// What the bucket takes, as a file picker's filter.
const ACCEPT = [
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif", "application/pdf",
  "video/mp4", "video/webm", "video/quicktime", "text/plain", "text/csv",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".zip", ".mov", ".heic",
].join(",");
// The type a browser may leave blank, from the name.
const BY_EXT = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", txt: "text/plain", csv: "text/csv",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};
const ALLOWED = new Set(Object.values(BY_EXT));
// The type to send it as: the browser's, when it's one the bucket takes; else from the name. A Mac's browser can leave
// a screen recording's or a dragged screenshot's blank or generic, and storage reads the file's own type, not the one
// asked for (Sean, Dec 2026: "it won't let me attach screenshot images or screen recording video files … from my Mac").
const typeOf = (file) => (ALLOWED.has(file.type) ? file.type : BY_EXT[String(file.name).split(".").pop()?.toLowerCase()] || "");

/** "1.2 MB", "340 KB". */
export const fileSize = (n) => {
  const b = Number(n) || 0;
  return b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
};

/** A file's name as a storage path allows: letters, digits, dots, dashes and underscores. */
const safeName = (name) => String(name).normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").slice(-120) || "file";

/**
 * The paperclip: a file picked is uploaded, then sent (`onSend(attachment)` → true once sent). One not sent is taken
 * away again. A file pasted into the message box (a screenshot copied to the clipboard) or dropped on it is sent the
 * same way (Dec 2026).
 */
export function AttachFile({ onSend, disabled = false }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const sendFile = useCallback(async (file) => {
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1048576) {
      toast.error(`That file is ${fileSize(file.size)}: files can be ${MAX_FILE_MB} MB at most. A long screen recording can be shared as a link.`);
      return;
    }
    const type = typeOf(file);
    if (!type) {
      const ext = String(file.name).includes(".") ? ` (.${String(file.name).split(".").pop()})` : "";
      toast.error(`That kind of file${ext} can't be sent: pictures, PDFs, Word, Excel, PowerPoint, text, ZIP and videos (MP4, MOV) can.`);
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    const login = auth?.user?.id;
    if (!login) {
      setBusy(false);
      toast.error("Sign in again to send a file.");
      return;
    }
    const path = `files/${login}/${crypto.randomUUID()}/${safeName(file.name)}`;
    // Under the type worked out: storage goes by the file's own.
    const body = file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
    const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: type, upsert: false });
    if (error) {
      console.error("[chat file]", file.name, file.type || "(no type)", "→", type, error.message);
      setBusy(false);
      toast.error(/mime|type/i.test(error.message) ? "That kind of file can't be sent." : /size|large/i.test(error.message) ? `Files can be ${MAX_FILE_MB} MB at most.` : "The file didn't upload. Try again.");
      return;
    }
    const sent = await onSend({ kind: "file", path, name: file.name.slice(0, 180), size: file.size, type });
    if (!sent) supabase.storage.from(BUCKET).remove([path]).catch(() => {});
    setBusy(false);
  }, [onSend]);
  const pick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    sendFile(file);
  };

  // Pasted or dropped on the message box (the form the paperclip is in).
  const ready = useRef(false);
  ready.current = !disabled && !busy;
  const sendRef = useRef(sendFile);
  sendRef.current = sendFile;
  useEffect(() => {
    const form = input.current?.closest("form");
    if (!form) return undefined;
    const fileIn = (list) => [...(list ?? [])].find((f) => f && f.size >= 0) ?? null;
    const onPaste = (e) => {
      const file = fileIn(e.clipboardData?.files);
      if (!file) return; // text: pasted as usual
      e.preventDefault();
      if (ready.current) sendRef.current(file);
    };
    const onDragOver = (e) => {
      if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (e) => {
      const file = fileIn(e.dataTransfer?.files);
      if (!file) return;
      e.preventDefault();
      if (ready.current) sendRef.current(file);
    };
    form.addEventListener("paste", onPaste);
    form.addEventListener("dragover", onDragOver);
    form.addEventListener("drop", onDrop);
    return () => {
      form.removeEventListener("paste", onPaste);
      form.removeEventListener("dragover", onDragOver);
      form.removeEventListener("drop", onDrop);
    };
  }, []);
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={pick} data-chat-file-input />
      <Button type="button" variant="ghost" size="icon" disabled={disabled || busy} onClick={() => input.current?.click()}
        aria-label={busy ? "Uploading the file" : "Attach a file"} title={busy ? "Uploading…" : `Attach a file (${MAX_FILE_MB} MB at most), or paste or drop one in`} data-chat-attach>
        {busy ? <Loader2 className="animate-spin" /> : <Paperclip />}
      </Button>
    </>
  );
}

/** A file sent in chat: a picture or a video shown, anything else a card to open or download. */
export function ChatFile({ att, mine = false, onLoad }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  const type = String(att?.type ?? "");
  const image = type.startsWith("image/") && !/heic|heif/.test(type);
  const video = /^video\/(mp4|webm|quicktime)$/.test(type);
  useEffect(() => {
    let live = true;
    if (!att?.path) return undefined;
    createClient().storage.from(BUCKET).createSignedUrl(att.path, 3600).then(({ data, error }) => {
      if (!live) return;
      if (error || !data?.signedUrl) setFailed(true);
      else setUrl(data.signedUrl);
    });
    return () => { live = false; };
  }, [att?.path]);
  const download = async () => {
    const { data, error } = await createClient().storage.from(BUCKET).createSignedUrl(att.path, 3600, { download: att.name || true });
    if (error || !data?.signedUrl) { toast.error("That file couldn't be opened. Try again."); return; }
    window.location.assign(data.signedUrl);
  };

  if (image && url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" data-chat-file="image" title={att.name}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={att.name || "Picture"} loading="lazy" onLoad={onLoad} className="my-0.5 block h-auto max-h-72 w-auto max-w-full rounded-xl" />
      </a>
    );
  }
  if (video && url) {
    return (
      <div data-chat-file="video" className="my-0.5">
        <video src={url} controls preload="metadata" playsInline onLoadedMetadata={onLoad} className="block max-h-80 w-full max-w-md rounded-xl bg-black" />
        <button type="button" onClick={download} className={cn("mt-1 inline-flex items-center gap-1 text-[0.7rem] underline-offset-2 hover:underline", mine ? "text-primary-foreground/80" : "text-muted-foreground")}>
          <Download className="size-3" /> {att.name} · {fileSize(att.size)}
        </button>
      </div>
    );
  }
  return (
    <button type="button" onClick={download} disabled={!url && !failed} data-chat-file="file" title={`Download ${att?.name ?? "the file"}`}
      className={cn("my-0.5 flex w-full max-w-xs items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors",
        mine ? "border-primary-foreground/30 bg-primary-foreground/10 hover:bg-primary-foreground/20" : "border-[var(--panel-border)] bg-background/70 hover:bg-background")}>
      <FileText className="size-6 shrink-0 opacity-80" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{att?.name ?? "File"}</span>
        <span className={cn("block text-[0.7rem]", mine ? "text-primary-foreground/75" : "text-muted-foreground")}>
          {failed ? "Couldn't be loaded" : `${fileSize(att?.size)} · Download`}
        </span>
      </span>
      <Download className="size-4 shrink-0 opacity-70" />
    </button>
  );
}
