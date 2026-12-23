"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Forward, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { forwardVoicemail } from "@/features/notifications/voicemail-actions";

const EMPTY = { ok: false, data: null, error: null, fieldErrors: null, values: null };
const ROLE = { admin: "Administrator", manager: "Manager", agent: "Agent", client: "Client" };
const NOTE_MAX = 300;

/**
 * Forward a voicemail (Sean, Dec 2026: "to other managers, admins, clients, & agents"): pick people by name, add a
 * note, and it goes to them in Lighthouse, by email too (the recording attached) unless unticked. `people`: who the
 * forwarder may message (getMessageRecipients), not themselves; `sid`: the recording.
 */
export default function ForwardVoicemail({ sid, people }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(forwardVoicemail, EMPTY);
  const [picked, setPicked] = useState([]);
  const [find, setFind] = useState("");
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length
    ? people.filter((p) => !picked.includes(p.id) && words.every((w) => `${p.name} ${p.company ?? ""} ${ROLE[p.role] ?? ""}`.toLowerCase().includes(w))).slice(0, 8)
    : [];

  useEffect(() => {
    if (state?.ok) {
      const n = state.data.sent;
      toast.success(`Forwarded to ${n} ${n === 1 ? "person" : "people"}${state.data.emailed ? ", by email too" : ""}`);
      setOpen(false);
      setPicked([]);
      setFind("");
    } else if (state?.error) {
      toast.error(state.error);
    }
  }, [state]);

  const add = (id) => { setPicked((xs) => (xs.includes(id) ? xs : [...xs, id])); setFind(""); };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" data-forward-voicemail><Forward /> Forward</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Forward this voicemail</DialogTitle>
          <DialogDescription>They get it in Lighthouse, where they can play it, and by email with the recording attached.</DialogDescription>
        </DialogHeader>
        <form action={formAction} className="space-y-4" data-forward-form>
          <input type="hidden" name="sid" value={sid} />
          {picked.map((id) => <input key={id} type="hidden" name="to" value={id} />)}
          <div className="space-y-2">
            <label htmlFor="forward-find" className="text-sm font-medium">Send to</label>
            {picked.length ? (
              <div className="flex flex-wrap gap-1.5" data-forward-picked>
                {picked.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-primary">
                    {byId.get(id)?.name}
                    <button type="button" onClick={() => setPicked((xs) => xs.filter((x) => x !== id))} aria-label={`Remove ${byId.get(id)?.name}`}
                      className="flex size-4 cursor-pointer items-center justify-center rounded-full hover:bg-primary/20"><X className="size-3" /></button>
                  </span>
                ))}
              </div>
            ) : null}
            <Input id="forward-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Type a name" autoComplete="off"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (matches[0]) add(matches[0].id); } }} data-forward-find />
            {matches.length ? (
              <ul className="max-h-56 overflow-y-auto rounded-md border border-[var(--panel-border)]" data-forward-matches>
                {matches.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => add(p.id)} className="flex w-full cursor-pointer items-baseline justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted/60" data-forward-person={p.id}>
                      <span className="font-medium">{p.name}</span>
                      <span className="text-xs text-muted-foreground">{[ROLE[p.role] ?? p.role, p.company].filter(Boolean).join(" · ")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : words.length ? <p className="text-xs text-muted-foreground">No one by that name.</p> : null}
            {state?.fieldErrors?.to ? <p className="text-xs text-destructive">{state.fieldErrors.to}</p> : null}
          </div>
          <div className="space-y-2">
            <label htmlFor="forward-note" className="text-sm font-medium">Note <span className="font-normal text-muted-foreground">(optional)</span></label>
            <Textarea id="forward-note" name="note" rows={2} maxLength={NOTE_MAX} placeholder="What they should know or do" data-forward-note />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" name="email" value="1" defaultChecked className="size-4 accent-[var(--primary)]" data-forward-email />
            Email it to them too, the recording attached
          </label>
          <DialogFooter>
            <Button type="submit" disabled={pending || !picked.length} data-forward-send>
              <Forward /> {pending ? "Forwarding…" : picked.length ? `Forward to ${picked.length} ${picked.length === 1 ? "person" : "people"}` : "Forward"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
