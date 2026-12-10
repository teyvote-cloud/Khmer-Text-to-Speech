import React, { useEffect, useRef, useState } from "react";
import { Download, Loader2, Pause, Play, Square } from "lucide-react";
import { downloadAudioAsFormat } from "../utils/ttsClient";

interface KhmerAudioPlayerProps {
  src: string | null;
  title: string;
  subtitle?: string;
  downloadName?: string;
  autoPlay?: boolean;
  onDurationMeasured?: (durationSec: number) => void;
  onError?: (msg: string) => void;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export const KhmerAudioPlayer: React.FC<KhmerAudioPlayerProps> = ({
  src,
  title,
  subtitle,
  downloadName = "khmer_preview.wav",
  autoPlay = false,
  onDurationMeasured,
  onError,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [downloadingFmt, setDownloadingFmt] = useState<"mp3" | "wav" | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    setCurrentTime(0);
    setDuration(0);
    setPlaying(false);

    if (!src) return;
    el.src = src;
    el.playbackRate = speed;
    el.load();

    if (autoPlay) {
      el.play()
        .then(() => setPlaying(true))
        .catch((err) => {
          setPlaying(false);
          if (
            err instanceof DOMException &&
            (err.name === "NotAllowedError" || err.name === "AbortError")
          ) {
            return;
          }
          onError?.(err instanceof Error ? err.message : "Audio playback failed.");
        });
    }
  }, [src, autoPlay]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  }, [speed]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      await el.play();
      setPlaying(true);
    } catch (err) {
      setPlaying(false);
      onError?.(err instanceof Error ? err.message : "Audio playback failed.");
    }
  };

  const stopPlay = () => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setCurrentTime(0);
    setPlaying(false);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = Number(e.target.value);
    setCurrentTime(next);
    if (audioRef.current) {
      audioRef.current.currentTime = next;
    }
  };

  const handleDownload = async (fmt: "mp3" | "wav") => {
    if (!src || downloadingFmt) return;
    setDownloadingFmt(fmt);
    try {
      await downloadAudioAsFormat(src, downloadName, fmt);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : `Failed to download ${fmt.toUpperCase()}.`);
    } finally {
      setDownloadingFmt(null);
    }
  };

  if (!src) return null;

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
      <audio
        ref={audioRef}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
            onDurationMeasured?.(Number(d.toFixed(2)));
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          onError?.("Unable to decode audio stream in browser.");
        }}
        className="hidden"
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-xs text-slate-500 truncate">{subtitle}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[0.85, 1, 1.15].map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => setSpeed(rate)}
              className={`px-2 py-1 text-xs font-mono rounded-md transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                speed === rate
                  ? "bg-white text-slate-900 border border-slate-300 font-semibold"
                  : "text-slate-600 hover:bg-slate-200/70"
              }`}
            >
              {rate}x
            </button>
          ))}
          <button
            type="button"
            disabled={downloadingFmt !== null}
            onClick={() => handleDownload("mp3")}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {downloadingFmt === "mp3" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            MP3
          </button>
          <button
            type="button"
            disabled={downloadingFmt !== null}
            onClick={() => handleDownload("wav")}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {downloadingFmt === "wav" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            WAV
          </button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={playing ? "Pause" : "Play"}
          className="w-9 h-9 rounded-lg bg-blue-700 text-white flex items-center justify-center hover:bg-blue-800 transition-colors shrink-0"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={stopPlay}
          aria-label="Stop"
          className="w-9 h-9 rounded-lg bg-white border border-slate-200 text-slate-700 flex items-center justify-center hover:bg-slate-100 transition-colors shrink-0"
        >
          <Square className="w-3.5 h-3.5" />
        </button>

        <input
          type="range"
          min={0}
          max={duration || 1}
          step={0.05}
          value={currentTime}
          onChange={handleSeek}
          aria-label="Audio playback timeline"
          className="flex-1 accent-blue-700"
        />

        <span className="text-xs font-mono text-slate-600 tabular-nums shrink-0">
          {formatClock(currentTime)} / {formatClock(duration)}
        </span>
      </div>
    </div>
  );
};
