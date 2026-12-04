"use client";

import type { AudioLevelSnapshot } from "@/lib/audio/audioLevel";

interface AudioMeterProps {
  level: AudioLevelSnapshot;
  isActive: boolean;
  signalDetected: boolean;
  label?: string;
}

export function AudioMeter({
  level,
  isActive,
  signalDetected,
  label = "Input Audio Level",
}: AudioMeterProps) {
  const activeSignal = isActive && level.peak >= 3;

  return (
    <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/40">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            {label}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isActive ? (
            activeSignal ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                Audio Signal Active
              </span>
            ) : signalDetected ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800 dark:bg-sky-950/70 dark:text-sky-300">
                Signal Verified (Currently Quiet)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                Waiting for Audio Sound...
              </span>
            )
          ) : (
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500 dark:bg-zinc-800 dark:text-zinc-400">
              Meter Idle
            </span>
          )}
        </div>
      </div>

      {/* RMS / Peak Progress Bar */}
      <div className="relative mb-3 h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800">
        <div
          className={`h-full transition-all duration-75 ${
            level.peak > 85
              ? "bg-rose-500"
              : level.peak > 55
              ? "bg-amber-500"
              : "bg-emerald-500"
          }`}
          style={{ width: `${Math.min(100, Math.max(0, level.rms))}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-slate-900/75 dark:bg-white/85"
          style={{ left: `${Math.min(99, Math.max(0, level.peak))}%` }}
          title={`Peak: ${level.peak}%`}
        />
      </div>

      {/* 16-band spectrum bars */}
      <div className="flex h-14 items-end gap-1.5 rounded-xl border border-slate-200/70 bg-slate-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950/60">
        {level.bands.map((val, idx) => (
          <div
            key={idx}
            className="flex-1 rounded-sm bg-gradient-to-t from-indigo-600 to-violet-400 transition-all duration-75 dark:from-indigo-500 dark:to-violet-300"
            style={{
              height: `${Math.max(8, isActive ? val : 8)}%`,
              opacity: isActive && val > 2 ? 1 : 0.25,
            }}
          />
        ))}
      </div>

      <div className="mt-2.5 flex items-center justify-between text-xs font-mono text-slate-500 dark:text-zinc-400">
        <span>RMS: {level.rms}%</span>
        <span>Peak: {level.peak}%</span>
      </div>
    </div>
  );
}
