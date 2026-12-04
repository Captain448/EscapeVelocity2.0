"use client";

import { useState } from "react";
import Link from "next/link";
import type { MeetingDecision, MeetingNotes } from "@/contracts";
import {
  CheckCircleIcon,
  CopyIcon,
  DownloadIcon,
  ShareIcon,
  ShieldCheckIcon,
} from "@/components/Icons";
import { formatTimestamp } from "@/lib/format";
import { getExportUrl } from "@/lib/api/meetings";

interface NotesViewProps {
  notes: MeetingNotes;
  shareUrl?: string | null;
  readOnly?: boolean;
  meetingTitle?: string;
  meetingId?: string;
  qrDataUrl?: string | null;
  onRevokeShare?: () => void;
}

const DECISION_STATUS_STYLES: Record<MeetingDecision["status"], string> = {
  confirmed:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300",
  proposed:
    "bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300",
  conditional:
    "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300",
  unclear:
    "bg-slate-200 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300",
};

function buildNotesMarkdown(notes: MeetingNotes, title = "Meeting Notes"): string {
  const lines: string[] = [`# ${title}`, "", "## Summary", notes.summary || "No summary.", ""];
  lines.push("## Decisions");
  if (notes.decisions.length === 0) {
    lines.push("- None recorded");
  } else {
    for (const d of notes.decisions) {
      const ts = d.timestamp !== null ? ` (${formatTimestamp(d.timestamp)})` : "";
      lines.push(`- **[${d.status.toUpperCase()}]** ${d.text}${ts}`);
    }
  }
  lines.push("", "## Action Items");
  if (notes.actionItems.length === 0) {
    lines.push("- None recorded");
  } else {
    for (const a of notes.actionItems) {
      const assignee = a.assignee ?? "Unassigned";
      const deadline = a.deadline ?? "No deadline";
      const ts = a.timestamp !== null ? ` @ ${formatTimestamp(a.timestamp)}` : "";
      lines.push(`- [ ] ${a.task} — *Assignee:* ${assignee} | *Deadline:* ${deadline}${ts}`);
    }
  }
  return lines.join("\n");
}

export function NotesView({
  notes,
  shareUrl,
  readOnly = false,
  meetingTitle,
  meetingId,
  qrDataUrl,
  onRevokeShare,
}: NotesViewProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  const resolvedShareHref = shareUrl
    ? shareUrl.startsWith("http")
      ? shareUrl
      : shareUrl.startsWith("/")
      ? shareUrl
      : `/share/${shareUrl}`
    : null;

  const fullShareUrl =
    typeof window !== "undefined" && resolvedShareHref
      ? resolvedShareHref.startsWith("http")
        ? resolvedShareHref
        : `${window.location.origin}${resolvedShareHref}`
      : resolvedShareHref;

  const handleCopyLink = async () => {
    if (!fullShareUrl) return;
    try {
      await navigator.clipboard.writeText(fullShareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard errors.
    }
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(buildNotesMarkdown(notes, meetingTitle));
      setCopiedMarkdown(true);
      window.setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      // Ignore clipboard errors.
    }
  };

  const handleDownloadMarkdown = () => {
    const md = buildNotesMarkdown(notes, meetingTitle);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(meetingTitle || "voxora-notes")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {!readOnly && resolvedShareHref && (
        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/90 to-white p-5 shadow-xs dark:border-indigo-900/60 dark:from-indigo-950/35 dark:to-zinc-950">
          <div className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  <ShareIcon className="h-3.5 w-3.5" />
                  Shareable Read-Only Notes URL
                </p>
                <p className="mt-1.5 truncate rounded-lg border border-indigo-200/80 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-700 dark:border-indigo-900/60 dark:bg-zinc-900 dark:text-zinc-300">
                  {fullShareUrl}
                </p>
              </div>
            </div>

            <p className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-400">
              <ShieldCheckIcon className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span>
                Anyone possessing this link can read the shared notes and transcript (read-only).
              </span>
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-zinc-800"
              >
                <CopyIcon className="h-3.5 w-3.5" />
                <span>{copiedLink ? "Link Copied!" : "Copy Link"}</span>
              </button>
              <Link
                href={resolvedShareHref}
                target="_blank"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                Open Share Page
              </Link>
              {meetingId && (
                <a
                  href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/qr?format=png`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700 dark:bg-zinc-900 dark:text-indigo-300 dark:hover:bg-zinc-800"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  <span>Download QR PNG</span>
                </a>
              )}
              {onRevokeShare && (
                <button
                  type="button"
                  onClick={onRevokeShare}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
                >
                  Revoke Share Link
                </button>
              )}
            </div>

            {qrDataUrl && (
              <div className="flex items-center gap-3 rounded-xl border border-indigo-200/70 bg-white/90 p-2.5 dark:border-indigo-900/50 dark:bg-zinc-900/80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrDataUrl}
                  alt="Share link QR code"
                  className="h-20 w-20 rounded-lg border border-slate-200 bg-white p-1 dark:border-zinc-700"
                />
                <div className="text-xs text-slate-600 dark:text-zinc-400">
                  <p className="font-semibold text-slate-800 dark:text-zinc-200">
                    Scan to view meeting notes
                  </p>
                  <p className="mt-0.5">
                    Share this QR code with attendees for read-only notes and transcript access.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Export toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircleIcon className="h-4 w-4" />
          Structured Notes Ready
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <CopyIcon className="h-3.5 w-3.5" />
            <span>{copiedMarkdown ? "Copied MD" : "Copy Markdown"}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <DownloadIcon className="h-3.5 w-3.5" />
            <span>Export .md</span>
          </button>
          {meetingId && (
            <a
              href={getExportUrl(`/api/meetings/${encodeURIComponent(meetingId)}/export/summary.pdf`)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              <span>Export PDF</span>
            </a>
          )}
        </div>
      </div>

      {/* Summary */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-950">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
          Executive Summary
        </h3>
        <p className="mt-2.5 text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
          {notes.summary || "No summary generated."}
        </p>
      </section>

      {/* Decisions */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            Decisions
          </h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
            {notes.decisions.length}
          </span>
        </div>

        {notes.decisions.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-zinc-400">
            No explicit decisions captured.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {notes.decisions.map((decision, idx) => (
              <li
                key={idx}
                className="flex flex-col gap-2 rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 sm:flex-row sm:items-start sm:justify-between dark:border-zinc-800 dark:bg-zinc-900/50"
              >
                <p className="text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
                  {decision.text}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                      DECISION_STATUS_STYLES[decision.status]
                    }`}
                  >
                    {decision.status}
                  </span>
                  {decision.timestamp !== null && (
                    <span className="font-mono text-xs text-slate-500 dark:text-zinc-400">
                      {formatTimestamp(decision.timestamp)}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Action Items */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
            Action Items
          </h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
            {notes.actionItems.length}
          </span>
        </div>

        {notes.actionItems.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500 dark:text-zinc-400">
            No action items identified.
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {notes.actionItems.map((item, idx) => (
              <li
                key={idx}
                className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50"
              >
                <p className="text-sm font-medium text-slate-900 dark:text-zinc-100">
                  {item.task}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-zinc-400">
                  <span>
                    Assignee:{" "}
                    <strong className="font-semibold text-slate-800 dark:text-zinc-200">
                      {item.assignee ?? "Unassigned"}
                    </strong>
                  </span>
                  <span>
                    Deadline:{" "}
                    <strong className="font-semibold text-slate-800 dark:text-zinc-200">
                      {item.deadline ?? "Not specified"}
                    </strong>
                  </span>
                  {item.timestamp !== null && (
                    <span className="font-mono text-slate-500">
                      @{formatTimestamp(item.timestamp)}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
