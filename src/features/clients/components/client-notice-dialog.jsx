"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { sendClientNotice } from "@/features/clients/notice-actions";

const STATUSES = [["active", "Active"], ["paused", "Paused"], ["completed", "Completed"]];
const TEXT_MAX = 600;

/**
 * Notify clients (Sean, Dec 2026: "send out a bulk text or email notification if anything ever goes wrong"): to the
 * clients of the statuses ticked (Active to begin with), by email, text or both; how many each reaches shown before
 * sending. `clients`: [{ status: "active" | "paused" | "completed", email: boolean, mobile: boolean }].
 */
export default function ClientNoticeDialog({ clients }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(["active"]);
  const [channel, setChannel] = useState("email");
  const [body, setBody] = useState("");
  const [state, action, pending] = useActionState(sendClientNotice, null);

  const chosen = clients.filter((c) => picked.includes(c.status));
  const emails = chosen.filter((c) => c.email).length;
  const mobiles = chosen.filter((c) => c.mobile).length;
  const reach = [channel !== "text" ? `${emails} by email` : null, channel !== "email" ? `${mobiles} by text` : null].filter(Boolean).join(" · ");

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      const d = state.data;
      const sent = [d.emailsSent ? `${d.emailsSent} email${d.emailsSent === 1 ? "" : "s"}` : null, d.textsSent ? `${d.textsSent} text${d.textsSent === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ") || "Nothing";
      toast.success(`${sent} sent to ${d.clients} client${d.clients === 1 ? "" : "s"}${d.failed.length ? ` · ${d.failed.length} not sent` : ""}`);
      if (d.failed.length) toast.error(d.failed.slice(0, 3).map((f) => `${f.client} (${f.by}): ${f.why}`).join("\n"));
      setOpen(false);
      setBody("");
    } else if (!state.fieldErrors) toast.error(state.error);
  }, [state]);

  const fe = (k) => state?.fieldErrors?.[k];
  const toggle = (s) => setPicked((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" data-client-notice-open><Megaphone /> Notify clients</Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Notify clients</DialogTitle>
          <DialogDescription>One message to every client of the statuses ticked: by email to the client&apos;s email, by text to the client&apos;s mobile.</DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3" data-client-notice-form>
          <Field label="Send to" error={fe("status")}>
            <div className="flex flex-wrap gap-4 pt-1">
              {STATUSES.map(([k, label]) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" name="status" value={k} checked={picked.includes(k)} onChange={() => toggle(k)} className="size-4 accent-[var(--primary)]" />
                  {label} <span className="text-xs text-muted-foreground">({clients.filter((c) => c.status === k).length})</span>
                </label>
              ))}
            </div>
          </Field>
          <Field label="How" error={fe("channel")}>
            <Select name="channel" value={channel} onChange={(e) => setChannel(e.target.value)} data-client-notice-channel>
              <option value="email">Email</option>
              <option value="text">Text</option>
              <option value="both">Email and text</option>
            </Select>
          </Field>
          {channel !== "text" ? (
            <Field label="Email subject" error={fe("subject")}>
              <Input name="subject" maxLength={200} defaultValue={state?.values?.subject ?? ""} data-client-notice-subject />
            </Field>
          ) : null}
          <Field label="Message" error={fe("body")} hint={channel !== "email" ? `${body.length} of ${TEXT_MAX} characters (a text's most)` : undefined}>
            <Textarea name="body" rows={6} value={body} onChange={(e) => setBody(e.target.value)} maxLength={channel !== "email" ? TEXT_MAX : 5000} data-client-notice-body />
          </Field>
          <p className="text-sm text-muted-foreground" data-client-notice-reach>
            {chosen.length} client{chosen.length === 1 ? "" : "s"}: {reach || "nobody"}
            {channel !== "text" && chosen.length - emails ? ` · ${chosen.length - emails} with no email` : ""}
            {channel !== "email" && chosen.length - mobiles ? ` · ${chosen.length - mobiles} with no mobile` : ""}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={pending || !chosen.length || !body.trim()} data-client-notice-send>
              {pending ? <Loader2 className="animate-spin" /> : <Megaphone />} {pending ? "Sending…" : `Send to ${chosen.length} client${chosen.length === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
