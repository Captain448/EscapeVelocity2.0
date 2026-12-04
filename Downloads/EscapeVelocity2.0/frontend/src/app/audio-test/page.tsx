"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { AudioMeter } from "@/components/AudioMeter";
import { BrowserSupportBanner } from "@/components/BrowserSupportBanner";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  DownloadIcon,
  HeadphonesIcon,
  LayersIcon,
  MicIcon,
  MonitorAudioIcon,
} from "@/components/Icons";
import { useAudioCapture } from "@/hooks/useAudioCapture";
import {
  getSupportedAudioMimeTypes,
  type CaptureMode,
} from "@/lib/audio/audioCapture";
import { formatBytes, formatTimestamp } from "@/lib/format";

interface EnvironmentSupport {
  isSecureContext: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  hasGetDisplayMedia: boolean;
  hasAudioContext: boolean;
  hasMediaRecorder: boolean;
  supportedMimeTypes: string[];
}

const subscribeNoop = () => () => {};

function getEnvironmentSupport(): EnvironmentSupport {
  const hasAudioCtx = Boolean(
    window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
  );
  return {
    isSecureContext: window.isSecureContext,
    hasMediaDevices: Boolean(navigator.mediaDevices),
    hasGetUserMedia: Boolean(navigator.mediaDevices?.getUserMedia),
    hasGetDisplayMedia: Boolean(navigator.mediaDevices?.getDisplayMedia),
    hasAudioContext: hasAudioCtx,
    hasMediaRecorder: typeof MediaRecorder !== "undefined",
    supportedMimeTypes: getSupportedAudioMimeTypes(),
  };
}

let cachedEnv: EnvironmentSupport | null = null;
function getClientEnvSnapshot(): EnvironmentSupport | null {
  if (!cachedEnv) {
    cachedEnv = getEnvironmentSupport();
  }
  return cachedEnv;
}

const MODE_OPTIONS: Array<{
  mode: CaptureMode;
  title: string;
  subtitle: string;
}> = [
  {
    mode: "tab",
    title: "Another Browser Tab",
    subtitle: "Calls getDisplayMedia({ video: true, audio: true })",
  },
  {
    mode: "microphone",
    title: "Microphone Only",
    subtitle: "Calls getUserMedia({ audio: { echoCancellation, ... } })",
  },
  {
    mode: "combined",
    title: "Combined (Tab + Mic)",
    subtitle: "Mixes both once via AudioContext MediaStreamDestination",
  },
];

export default function AudioTestPage() {
  const [selectedMode, setSelectedMode] = useState<CaptureMode>("tab");
  const [eventLog, setEventLog] = useState<string[]>([]);
  const env = useSyncExternalStore(
    subscribeNoop,
    getClientEnvSnapshot,
    () => null
  );

  const appendLog = (entry: string) => {
    const time = new Date().toLocaleTimeString();
    setEventLog((prev) => [`[${time}] ${entry}`, ...prev].slice(0, 30));
  };

  const capture = useAudioCapture({
    timesliceMs: 250,
    retainChunksForPlayback: true,
    onTrackEnded: (reason) => {
      appendLog(`Track ended externally: ${reason}`);
      void capture.stop().then((summary) => {
        appendLog(
          `Recording auto-stopped cleanly (${summary.chunkCount} chunks, ${formatBytes(
            summary.totalBytes
          )}).`
        );
      });
    },
  });

  const handleStartTest = async () => {
    appendLog(`Starting "${selectedMode}" capture...`);
    try {
      const info = await capture.start(selectedMode);
      appendLog(
        `Capture started! MIME="${info.mimeType}", audioTracks=${info.diagnostics.audioTrackCount}, sampleRate=${
          info.sampleRate ?? "default"
        }, channels=${info.channels ?? "default"}`
      );
      if (info.diagnostics.videoTracksStopped > 0) {
        appendLog(
          `Video track (${info.diagnostics.videoTracksStopped}) kept off transmission stream (audio-only stream passed to MediaRecorder).`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Capture failed: ${msg}`);
    }
  };

  const handleStopTest = async () => {
    appendLog("Stopping MediaRecorder and flushing final chunk...");
    const summary = await capture.stop();
    appendLog(
      `Stopped! Total chunks=${summary.chunkCount}, totalSize=${formatBytes(
        summary.totalBytes
      )}, playbackReady=${summary.playbackUrl ? "yes" : "no"}`
    );
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <BrowserSupportBanner />

      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-50">
            Tab &amp; Microphone Audio Capture Test Bench
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-zinc-400">
            Verify cross-tab audio capture, Web Audio mixing, MediaRecorder MIME
            format, and chunk telemetry before live meeting streaming.
          </p>
        </div>
        <Link
          href="/"
          className="text-sm font-medium text-indigo-600 hover:underline dark:text-indigo-400"
        >
          ← Back to Dashboard
        </Link>
      </div>

      {/* How to test another tab */}
      <div className="mb-6 rounded-2xl border border-amber-200/90 bg-amber-50/80 p-4 text-sm text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <p className="font-semibold">
          How to verify capturing audio from another browser tab:
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs sm:text-sm">
          <li>
            Open another tab playing sound (e.g., YouTube or Google Meet).
          </li>
          <li>
            Choose <strong>Another Browser Tab</strong> below and click{" "}
            <strong>Start Audio Capture Test</strong>.
          </li>
          <li>
            In the browser picker, select <strong>Chrome Tab / Edge Tab</strong>{" "}
            (not Window or Entire Screen) and enable{" "}
            <strong>&ldquo;Share tab audio&rdquo;</strong>.
          </li>
          <li>
            Watch the <strong>Audio Signal Active</strong> meter respond, then
            click <strong>Stop &amp; Prepare Playback</strong> to listen back.
          </li>
        </ol>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Controls & Meter */}
        <div className="space-y-6 lg:col-span-2">
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              1. Select Capture Source
            </h2>

            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {MODE_OPTIONS.map((option) => {
                const selected = selectedMode === option.mode;
                const Icon =
                  option.mode === "tab"
                    ? MonitorAudioIcon
                    : option.mode === "microphone"
                    ? MicIcon
                    : LayersIcon;
                return (
                  <button
                    key={option.mode}
                    type="button"
                    disabled={capture.isCapturing}
                    onClick={() => setSelectedMode(option.mode)}
                    className={`rounded-xl border p-3.5 text-left transition ${
                      selected
                        ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:border-indigo-500 dark:bg-indigo-950/40"
                        : "border-slate-200 bg-white hover:border-slate-300 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:border-zinc-700"
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <Icon
                      className={`mb-2 h-5 w-5 ${
                        selected
                          ? "text-indigo-600 dark:text-indigo-400"
                          : "text-slate-400"
                      }`}
                    />
                    <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      {option.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">
                      {option.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>

            {selectedMode === "combined" && (
              <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
                <HeadphonesIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                <span>
                  <strong>Headphones recommended:</strong> Combined mode mixes
                  tab audio and microphone. Headphones prevent echo and
                  duplicate speech.
                </span>
              </div>
            )}

            {capture.error && (
              <div
                role="alert"
                className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div>
                    <p className="font-semibold">
                      Capture Error ({capture.errorCode || "ERROR"})
                    </p>
                    <p className="mt-1 text-xs leading-relaxed">
                      {capture.error}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={capture.clearError}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold hover:bg-rose-200/60 dark:hover:bg-rose-900/50"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {!capture.isCapturing ? (
                  <button
                    type="button"
                    onClick={handleStartTest}
                    className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/20 hover:bg-indigo-500"
                  >
                    Start Audio Capture Test
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopTest}
                    className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-500"
                  >
                    Stop &amp; Prepare Playback
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                {capture.isCapturing && (
                  <span className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white">
                    <span className="h-2 w-2 rounded-full bg-white animate-ping" />
                    CAPTURING
                  </span>
                )}
                <span className="font-mono text-lg font-semibold text-slate-900 dark:text-zinc-100">
                  {formatTimestamp(capture.elapsedSeconds)}
                </span>
              </div>
            </div>
          </section>

          <AudioMeter
            level={capture.level}
            isActive={capture.isCapturing}
            signalDetected={capture.telemetry.signalDetected}
            label={
              selectedMode === "tab"
                ? "Shared Tab Audio Level"
                : selectedMode === "microphone"
                ? "Microphone Audio Level"
                : "Mixed (Tab + Mic) Audio Level"
            }
          />

          {/* Chunk Telemetry */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              MediaRecorder Chunk Telemetry
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-slate-500">Chunks Emitted</p>
                <p className="mt-1 font-mono text-lg font-semibold">
                  {capture.telemetry.chunkCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-slate-500">Total Captured</p>
                <p className="mt-1 font-mono text-lg font-semibold">
                  {formatBytes(capture.telemetry.totalBytes)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-slate-500">Last Chunk</p>
                <p className="mt-1 font-mono text-lg font-semibold">
                  {formatBytes(capture.telemetry.lastChunkBytes)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-xs text-slate-500">Avg Interval</p>
                <p className="mt-1 font-mono text-lg font-semibold">
                  {capture.telemetry.avgIntervalMs} ms
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-4 text-xs text-slate-600 dark:text-zinc-400">
              <span>
                Actual MIME:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-900 dark:bg-zinc-800 dark:text-zinc-100">
                  {capture.actualMimeType || "not started"}
                </code>
              </span>
              <span>
                Sample Rate:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-900 dark:bg-zinc-800 dark:text-zinc-100">
                  {capture.sampleRate
                    ? `${capture.sampleRate} Hz`
                    : "browser default"}
                </code>
              </span>
              <span>
                Channels:{" "}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-900 dark:bg-zinc-800 dark:text-zinc-100">
                  {capture.channels ?? "default"}
                </code>
              </span>
            </div>
          </section>

          {capture.playbackUrl && (
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircleIcon className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h2 className="text-base font-semibold text-emerald-950 dark:text-emerald-200">
                      Recorded Audio Ready for Playback
                    </h2>
                    <p className="text-xs text-emerald-800 dark:text-emerald-300">
                      Press play to confirm the captured tab/mic audio sounds
                      clean.
                    </p>
                  </div>
                </div>
                <a
                  href={capture.playbackUrl}
                  download={`vinxa-audio-test-${selectedMode}.webm`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-700 dark:bg-zinc-900 dark:text-emerald-200"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  <span>Download Test Audio</span>
                </a>
              </div>
              <audio
                controls
                src={capture.playbackUrl}
                className="mt-4 w-full"
              />
            </section>
          )}
        </div>

        {/* Diagnostics Sidebar */}
        <aside className="space-y-6">
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Browser Capabilities
            </h2>
            {env ? (
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Secure Context</dt>
                  <dd
                    className={
                      env.isSecureContext
                        ? "font-semibold text-emerald-600"
                        : "font-semibold text-rose-600"
                    }
                  >
                    {env.isSecureContext ? "Yes (OK)" : "No"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">getDisplayMedia (Tab)</dt>
                  <dd className="font-semibold">
                    {env.hasGetDisplayMedia ? "Supported" : "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">getUserMedia (Mic)</dt>
                  <dd className="font-semibold">
                    {env.hasGetUserMedia ? "Supported" : "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">AudioContext Mixer</dt>
                  <dd className="font-semibold">
                    {env.hasAudioContext ? "Supported" : "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">MediaRecorder</dt>
                  <dd className="font-semibold">
                    {env.hasMediaRecorder ? "Supported" : "Unavailable"}
                  </dd>
                </div>
                <div className="pt-2">
                  <dt className="mb-1.5 text-slate-500">
                    Supported Audio MIME Types
                  </dt>
                  <dd className="space-y-1">
                    {env.supportedMimeTypes.map((mime) => (
                      <div
                        key={mime}
                        className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] dark:bg-zinc-800"
                      >
                        {mime}
                      </div>
                    ))}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-2 text-xs text-slate-500">Checking browser...</p>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
              Captured Tracks
            </h2>
            {!capture.diagnostics ? (
              <p className="mt-2 text-xs text-slate-500">
                Start capture to inspect audio/video track details.
              </p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {capture.diagnostics.tracks.map((track, idx) => (
                  <li
                    key={idx}
                    className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div className="flex items-center justify-between font-semibold">
                      <span className="uppercase">{track.kind}</span>
                      <span
                        className={
                          track.kind === "audio"
                            ? "text-emerald-600"
                            : "text-slate-500"
                        }
                      >
                        {track.kind === "audio"
                          ? "Streamed"
                          : "Not transmitted"}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-slate-600 dark:text-zinc-400">
                      {track.label}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                      state={track.readyState} muted={String(track.muted)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Event Log
              </h2>
              {eventLog.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEventLog([])}
                  className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-zinc-200"
                >
                  Clear
                </button>
              )}
            </div>
            {eventLog.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No events yet.</p>
            ) : (
              <ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto font-mono text-[11px] text-slate-600 dark:text-zinc-400">
                {eventLog.map((entry, idx) => (
                  <li key={idx} className="leading-snug">
                    {entry}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
