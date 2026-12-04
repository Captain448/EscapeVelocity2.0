"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Speaker, TranscriptSegment } from "@/contracts";
import { CopyIcon, SearchIcon } from "@/components/Icons";
import { formatSpeakerName, formatTimestamp } from "@/lib/format";

interface TranscriptViewProps {
  segments: TranscriptSegment[];
  interimSegment: TranscriptSegment | null;
  speakers: Speaker[];
  isRecording?: boolean;
  allowSpeakerRename?: boolean;
  emptyMessage?: string;
  translationsBySegmentId?: Record<string, string>;
}

const SPEAKER_BADGE_STYLES = [
  "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300",
  "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
  "bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300",
  "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/70 dark:text-cyan-300",
];

export function TranscriptView({
  segments,
  interimSegment,
  speakers,
  isRecording = false,
  allowSpeakerRename = false,
  emptyMessage = "No transcript lines yet. Start recording to stream live speech.",
  translationsBySegmentId,
}: TranscriptViewProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState<number | "all">("all");
  const [customSpeakerNames, setCustomSpeakerNames] = useState<
    Record<number, string>
  >({});
  const [editingSpeakerId, setEditingSpeakerId] = useState<number | null>(null);
  const [draftName, setDraftName] = useState("");
  const [copied, setCopied] = useState(false);

  const isZeroIndexed = useMemo(() => {
    return (
      speakers.some((s) => s.speakerId === 0) ||
      segments.some((s) => s.speakerId === 0) ||
      interimSegment?.speakerId === 0
    );
  }, [speakers, segments, interimSegment]);

  const effectiveSpeakers = useMemo<Speaker[]>(() => {
    const map = new Map<number, Speaker>();
    for (const sp of speakers) {
      map.set(sp.speakerId, sp);
    }
    for (const seg of segments) {
      if (seg.speakerId !== null && !map.has(seg.speakerId)) {
        map.set(seg.speakerId, {
          speakerId: seg.speakerId,
          displayName: `Speaker ${
            isZeroIndexed ? seg.speakerId + 1 : seg.speakerId
          }`,
        });
      }
    }
    return Array.from(map.values())
      .map((sp) => ({
        speakerId: sp.speakerId,
        displayName: customSpeakerNames[sp.speakerId] || sp.displayName,
      }))
      .sort((a, b) => a.speakerId - b.speakerId);
  }, [speakers, segments, isZeroIndexed, customSpeakerNames]);

  const resolveSpeakerLabel = (speakerId: number | null): string => {
    if (speakerId !== null && customSpeakerNames[speakerId]) {
      return customSpeakerNames[speakerId];
    }
    return formatSpeakerName(speakerId, effectiveSpeakers, isZeroIndexed);
  };

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return segments.filter((seg) => {
      if (speakerFilter !== "all" && seg.speakerId !== speakerFilter) {
        return false;
      }
      if (q && !seg.text.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [segments, speakerFilter, searchQuery]);

  useEffect(() => {
    if (!searchQuery && speakerFilter === "all") {
      bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [segments.length, interimSegment?.text, searchQuery, speakerFilter]);

  const handleCopyTranscript = async () => {
    if (segments.length === 0) return;
    const text = segments
      .map(
        (s) =>
          `[${formatTimestamp(s.startTime)} - ${formatTimestamp(
            s.endTime
          )}] ${resolveSpeakerLabel(s.speakerId)}: ${s.text}`
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard denial.
    }
  };

  const commitSpeakerRename = (speakerId: number) => {
    const trimmed = draftName.trim();
    if (trimmed) {
      setCustomSpeakerNames((prev) => ({ ...prev, [speakerId]: trimmed }));
    }
    setEditingSpeakerId(null);
    setDraftName("");
  };

  return (
    <div className="flex flex-col rounded-2xl border border-slate-200/90 bg-white shadow-xs dark:border-zinc-800 dark:bg-zinc-950">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-5 py-3.5 dark:border-zinc-800">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            Transcript
          </h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
            {segments.length} final{segments.length === 1 ? "" : "s"}
          </span>
          {isRecording && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500 animate-pulse" />
              Streaming
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {segments.length > 0 && (
            <button
              type="button"
              onClick={handleCopyTranscript}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <CopyIcon className="h-3.5 w-3.5" />
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter & Speaker Bar */}
      {(segments.length > 0 || effectiveSpeakers.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 dark:border-zinc-800/70 dark:bg-zinc-900/40">
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <SearchIcon className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transcript..."
              aria-label="Search transcript"
              className="w-full rounded-lg border border-slate-200 bg-white py-1 pr-2.5 pl-8 text-xs text-slate-800 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200"
            />
          </div>

          {effectiveSpeakers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSpeakerFilter("all")}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  speakerFilter === "all"
                    ? "bg-slate-800 text-white dark:bg-zinc-200 dark:text-zinc-900"
                    : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                }`}
              >
                All
              </button>
              {effectiveSpeakers.map((sp) => {
                const active = speakerFilter === sp.speakerId;
                return editingSpeakerId === sp.speakerId ? (
                  <form
                    key={sp.speakerId}
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitSpeakerRename(sp.speakerId);
                    }}
                    className="inline-flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      onBlur={() => commitSpeakerRename(sp.speakerId)}
                      autoFocus
                      className="w-24 rounded border border-indigo-400 bg-white px-1.5 py-0.5 text-[11px] outline-none dark:bg-zinc-950"
                    />
                  </form>
                ) : (
                  <button
                    key={sp.speakerId}
                    type="button"
                    onClick={() =>
                      setSpeakerFilter(active ? "all" : sp.speakerId)
                    }
                    onDoubleClick={() => {
                      if (!allowSpeakerRename) return;
                      setEditingSpeakerId(sp.speakerId);
                      setDraftName(sp.displayName);
                    }}
                    title={
                      allowSpeakerRename
                        ? "Click to filter, double-click to rename locally"
                        : "Click to filter by speaker"
                    }
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                    }`}
                  >
                    {sp.displayName}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Segments List */}
      <div className="max-h-[480px] min-h-[260px] space-y-3 overflow-y-auto p-5">
        {segments.length === 0 && !interimSegment ? (
          <div className="flex h-52 items-center justify-center text-center text-sm text-slate-500 dark:text-zinc-400">
            {emptyMessage}
          </div>
        ) : filteredSegments.length === 0 && !interimSegment ? (
          <div className="flex h-40 items-center justify-center text-center text-sm text-slate-500 dark:text-zinc-400">
            No transcript lines match your current filter.
          </div>
        ) : (
          <>
            {filteredSegments.map((segment) => {
              const badgeClass =
                segment.speakerId !== null
                  ? SPEAKER_BADGE_STYLES[
                      Math.abs(segment.speakerId) % SPEAKER_BADGE_STYLES.length
                    ]
                  : "bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300";

              return (
                <div
                  key={segment.id}
                  className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 transition-colors hover:border-slate-200 dark:border-zinc-800/80 dark:bg-zinc-900/45 dark:hover:border-zinc-700"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${badgeClass}`}
                    >
                      {resolveSpeakerLabel(segment.speakerId)}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                      {formatTimestamp(segment.startTime)} –{" "}
                      {formatTimestamp(segment.endTime)}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
                    {segment.text}
                  </p>
                  {translationsBySegmentId?.[segment.id] && (
                    <p className="mt-1.5 border-l-2 border-indigo-400 pl-2.5 text-xs leading-relaxed text-indigo-700 dark:text-indigo-300">
                      {translationsBySegmentId[segment.id]}
                    </p>
                  )}
                </div>
              );
            })}

            {interimSegment && (
              <div className="rounded-xl border border-dashed border-indigo-300 bg-indigo-50/60 p-3.5 dark:border-indigo-800 dark:bg-indigo-950/25">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-800 dark:bg-indigo-950/80 dark:text-indigo-300">
                      {resolveSpeakerLabel(interimSegment.speakerId)}
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      Interim (provisional)
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                    {formatTimestamp(interimSegment.startTime)}
                  </span>
                </div>
                <p className="text-sm italic leading-relaxed text-slate-600 dark:text-zinc-300">
                  {interimSegment.text}
                </p>
              </div>
            )}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {allowSpeakerRename && effectiveSpeakers.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-2 text-[11px] text-slate-400 dark:border-zinc-800/80 dark:text-zinc-500">
          Tip: Double-click any speaker pill above to rename them locally in your view. Note: Diarization may merge overlapping voices.
        </div>
      )}
    </div>
  );
}
