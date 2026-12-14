"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { reach } from "@/lib/reach";
import { stopWatching } from "@/features/alerts/actions";

/** Takes one person off one client's watchers. */
export default function StopWatchingButton({ userId, companyId, client }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const click = () =>
    startTransition(async () => {
      const fd = new FormData();
      fd.set("user", String(userId));
      fd.set("company", String(companyId));
      const res = await reach(() => stopWatching(fd));
      if (res?.ok === false) toast.error(res.error ?? "Could not save that change.");
      else {
        toast.success(`No longer watching ${client}`);
        router.refresh();
      }
    });
  return (
    <button
      type="button"
      data-stop-watching={companyId}
      onClick={click}
      disabled={pending}
      aria-label={`Stop watching ${client}`}
      title="Stop watching"
      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
    >
      <X className="size-3.5" />
    </button>
  );
}
