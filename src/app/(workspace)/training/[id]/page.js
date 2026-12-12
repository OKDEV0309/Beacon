import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, EyeOff, GraduationCap, Play } from "lucide-react";
import Link from "@/components/shared/intent-link";
import Topbar from "@/components/layout/topbar";
import { Card } from "@/components/ui/card";
import { getTrainingVideo, getTrainingVideos } from "@/features/training/queries";
import { getCurrentUser } from "@/lib/server/session";
import TrainingVideoForm from "@/features/training/components/training-video-form";
import TrainingPlayer from "@/features/training/components/training-player";
import { clockOf } from "@/features/training/format";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** One training video, playing, with what it covers and the others in its category beside it. */
export default async function TrainingVideoPage({ params }) {
  const { id } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id)) notFound();
  const [video, all, me] = await Promise.all([getTrainingVideo(id), getTrainingVideos(), getCurrentUser()]);
  if (!video) notFound();
  const admin = me?.role === "admin";
  const others = all.filter((v) => v.category === video.category);
  // Up next: the one after it in the library's order (into the next category at the end of this one).
  const next = all[all.findIndex((v) => v.id === video.id) + 1] ?? null;
  return (
    <>
      <Topbar title="Training" sub={video.category} />
      <div className="flex-1 space-y-4 p-4 sm:p-6">
        <Link href="/training" className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" aria-hidden /> All videos
        </Link>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <Card className="overflow-hidden" data-training-watch={video.id}>
            {video.video || video.stream ? (
              <TrainingPlayer key={video.id} stream={video.stream} src={video.video} poster={video.thumbnail}
                className="aspect-video w-full bg-black" />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center bg-muted text-sm text-muted-foreground">This video can&apos;t be played right now.</div>
            )}
            <div className="space-y-2 p-5">
              <div className="flex items-start gap-3">
                <h1 className="flex-1 text-xl font-semibold" data-training-heading>{video.title}</h1>
                {admin ? <TrainingVideoForm video={video} categories={[...new Set(all.map((v) => v.category))]} /> : null}
              </div>
              <p className="text-xs text-muted-foreground">{video.category}{video.seconds ? ` · ${clockOf(video.seconds)}` : ""}</p>
              {admin && !video.published ? (
                <p className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400" data-training-hidden-note>
                  <EyeOff className="size-3.5" aria-hidden /> Hidden: only administrators see it until it&apos;s shown.
                </p>
              ) : null}
              {video.summary ? <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{video.summary}</p> : null}
              {next ? (
                <Link href={`/training/${next.id}`} className="inline-flex items-center gap-1.5 pt-1 text-sm font-semibold text-primary hover:underline" data-training-next={next.id}>
                  Up next: {next.title} <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              ) : null}
            </div>
          </Card>
          <Card className="h-fit" data-training-more>
            <div className="flex items-center gap-2 border-b border-[var(--panel-border)] px-4 py-3 text-sm font-semibold">
              <GraduationCap className="size-4 text-primary" aria-hidden /> More in {video.category}
            </div>
            <ol className="divide-y divide-[var(--panel-border)]">
              {others.map((v) => (
                <li key={v.id}>
                  <Link href={`/training/${v.id}`} aria-current={v.id === video.id ? "page" : undefined}
                    className={cn("flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/40", v.id === video.id && "bg-primary/5 font-semibold text-primary")}>
                    <span className="relative aspect-video w-20 shrink-0 overflow-hidden rounded bg-muted">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {v.thumbnail ? <img src={v.thumbnail} alt="" className="size-full object-cover" loading="lazy" /> : <Play className="absolute inset-0 m-auto size-4 text-muted-foreground" aria-hidden />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 leading-snug">{v.title}</span>
                      {v.seconds ? <span className="text-xs font-normal tabular-nums text-muted-foreground">{clockOf(v.seconds)}</span> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}
