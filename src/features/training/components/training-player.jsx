"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A training video, streamed (Dec 2026): HLS in short pieces at 480p, 720p and 1080p, the player starting small and
 * stepping up as the connection allows, and never fetching a size bigger than it's shown at. Nothing loads before Play
 * but the thumbnail. Safari plays the stream itself; other browsers through hls.js, loaded only here. A video without
 * a stream yet, a browser that can't take one, or a stream that fails: the MP4, as before.
 */
export default function TrainingPlayer({ stream, src, poster, className, ...rest }) {
  const ref = useRef(null);
  // "stream" while the stream is in use; "file" once it's fallen back to the MP4.
  const [mode, setMode] = useState(stream ? "stream" : "file");
  // Where the stream was when it fell back, for the MP4 to pick up from.
  const resume = useRef(null);
  const toFile = () => {
    const el = ref.current;
    resume.current = el && el.currentTime > 0 ? { at: el.currentTime, playing: !el.paused } : null;
    setMode("file");
  };

  useEffect(() => {
    const el = ref.current;
    if (!el || mode !== "stream" || !stream) return undefined;
    // Safari (and iOS): HLS of its own.
    if (el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = stream;
      return () => { el.removeAttribute("src"); el.load(); };
    }
    let hls = null;
    let gone = false;
    const begin = () => hls?.startLoad(-1);
    import("hls.js/light").then(({ default: Hls }) => {
      if (gone) return;
      if (!Hls.isSupported()) { setMode("file"); return; }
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
      hls?.destroy();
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

  return (
    <video ref={ref} src={mode === "file" ? src ?? undefined : undefined} poster={poster ?? undefined} controls playsInline
      preload={mode === "file" ? "metadata" : "none"} className={className}
      data-training-player data-training-mode={mode} {...rest} />
  );
}
