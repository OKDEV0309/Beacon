"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Pause, Play, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A training video, streamed (Dec 2026): HLS in short pieces at 480p, 720p and 1080p, the player starting small and
 * stepping up as the connection allows, and never fetching a size bigger than it's shown at. Nothing loads before Play
 * but the thumbnail. Through hls.js (loaded only here) wherever it runs; else the browser's own HLS (older iPhones). A video without
 * a stream yet, a browser that can't take one, or a stream that fails: the MP4, as before. A big Play / Pause button
 * in the middle (Dec 2026), as well as the controls along the bottom: Play while it's stopped, Watch again at the end,
 * Pause while it plays (shown when the pointer is over the video, or for a moment after a tap), a spinner while it waits.
 */
export default function TrainingPlayer({ stream, src, poster, className, ...rest }) {
  const ref = useRef(null);
  // "stream" while the stream is in use; "file" once it's fallen back to the MP4.
  const [mode, setMode] = useState(stream ? "stream" : "file");
  // Where the stream was when it fell back, for the MP4 to pick up from.
  const resume = useRef(null);
  // What the middle button shows: "paused" (Play), "playing" (Pause), "waiting" (a spinner) or "ended" (Watch again).
  const [status, setStatus] = useState("paused");
  // Shown for a moment after a tap or a move, while it plays (a touch screen has no hover).
  const [awake, setAwake] = useState(false);
  const sleepTimer = useRef(null);
  const wake = () => {
    setAwake(true);
    clearTimeout(sleepTimer.current);
    sleepTimer.current = setTimeout(() => setAwake(false), 2000);
  };
  useEffect(() => () => clearTimeout(sleepTimer.current), []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const now = () => setStatus(el.ended ? "ended" : el.paused ? "paused" : el.readyState < 3 ? "waiting" : "playing");
    const events = ["play", "playing", "pause", "ended", "waiting", "canplay", "seeked", "emptied"];
    events.forEach((e) => el.addEventListener(e, now));
    now();
    return () => events.forEach((e) => el.removeEventListener(e, now));
  }, []);

  const toggle = (e) => {
    e.stopPropagation();
    const el = ref.current;
    if (!el) return;
    // A tap on a playing video with the button hidden: the button shown first, as a player does on a phone.
    if (!el.paused && !awake && e.nativeEvent?.pointerType === "touch") { wake(); return; }
    if (el.ended) el.currentTime = 0;
    if (el.paused || el.ended) el.play().catch(() => {});
    else el.pause();
    wake();
  };
  const toFile = () => {
    const el = ref.current;
    resume.current = el && el.currentTime > 0 ? { at: el.currentTime, playing: !el.paused } : null;
    setMode("file");
  };

  useEffect(() => {
    const el = ref.current;
    if (!el || mode !== "stream" || !stream) return undefined;
    let hls = null;
    let gone = false;
    let native = false;
    const begin = () => hls?.startLoad(-1);
    const nativeFailed = () => toFile();
    import("hls.js/light").then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) {
        // No Media Source (older iPhones): the browser's own HLS, where it has one; else the MP4.
        if (!el.canPlayType("application/vnd.apple.mpegurl")) { toFile(); return; }
        native = true;
        el.addEventListener("error", nativeFailed, { once: true });
        el.src = stream;
        return;
      }
      hls = new Hls({
        autoStartLoad: false,         // nothing fetched until Play
        capLevelToPlayerSize: true,   // no 1080p into a small player
        startLevel: -1,               // the first size from how fast the connection is
        maxBufferLength: 20,          // seconds ahead kept: enough to ride a slow patch, not the whole video
        maxMaxBufferLength: 40,
        backBufferLength: 30,
      });
      let recovered = false;
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        // A dropped connection: tried once more; anything else, or again: the MP4.
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !recovered) { recovered = true; hls.startLoad(); return; }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
        toFile();
        hls.destroy();
        hls = null;
      });
      hls.loadSource(stream);
      hls.attachMedia(el);
      el.addEventListener("play", begin, { once: true });
      if (!el.paused) begin();
    }).catch(() => { if (!gone) toFile(); });
    return () => {
      gone = true;
      el.removeEventListener("play", begin);
      el.removeEventListener("error", nativeFailed);
      hls?.destroy();
      if (native) { el.removeAttribute("src"); el.load(); }
    };
  }, [stream, mode]);

  useEffect(() => {
    // Fallen back while playing: the MP4 picks up where the stream was.
    const el = ref.current;
    const from = resume.current;
    if (!el || mode !== "file" || !from) return;
    resume.current = null;
    el.addEventListener("loadedmetadata", () => {
      el.currentTime = from.at;
      if (from.playing) el.play().catch(() => {});
    }, { once: true });
  }, [mode]);

  const shown = status !== "playing" || awake;
  const label = status === "ended" ? "Watch again" : status === "paused" ? "Play" : "Pause";
  return (
    <div className="group relative" onPointerMove={status === "playing" ? wake : undefined}>
      <video ref={ref} src={mode === "file" ? src ?? undefined : undefined} poster={poster ?? undefined} controls playsInline
        preload={mode === "file" ? "metadata" : "none"} className={className}
        data-training-player data-training-mode={mode} {...rest} />
      {/* Clear of the controls along the bottom: only the button itself takes a click. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14 flex items-center justify-center">
        {status === "waiting" ? (
          <span className="flex size-16 items-center justify-center rounded-full bg-black/55 text-white sm:size-20" aria-hidden>
            <Loader2 className="size-8 animate-spin sm:size-10" />
          </span>
        ) : (
          <button type="button" onClick={toggle} aria-label={label} title={label} data-training-toggle-play={status}
            className={cn("pointer-events-auto flex size-16 items-center justify-center rounded-full bg-black/55 text-white shadow-lg ring-1 ring-white/25 backdrop-blur-sm transition-all duration-200 hover:scale-105 hover:bg-primary/90 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:size-20",
              shown ? "opacity-100" : "opacity-0 group-hover:opacity-100")}>
            {status === "ended" ? <RotateCcw className="size-8 sm:size-9" aria-hidden />
              : status === "paused" ? <Play className="ml-1 size-8 fill-current sm:size-9" aria-hidden />
              : <Pause className="size-8 fill-current sm:size-9" aria-hidden />}
          </button>
        )}
      </div>
    </div>
  );
}
