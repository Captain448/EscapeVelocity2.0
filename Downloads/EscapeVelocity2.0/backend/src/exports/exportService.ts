import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import type { MeetingBrief, MeetingTask } from "../../../shared/contracts/voxora";
import { defaultSpeakerDisplayName } from "../database";
import type { MeetingRecord } from "../database/types";

function formatClock(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "--:--";
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function generateQrCodePngBuffer(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    width: 320,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

export async function generateQrCodeDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: "M",
  });
}

export function formatTranscriptTxt(
  meeting: MeetingRecord,
  segments: TranscriptSegment[],
  speakers: Speaker[],
): string {
  const speakerMap = new Map<number, string>();
  for (const s of speakers) speakerMap.set(s.speakerId, s.displayName);

  const lines = [
    `VOXORA — Meeting Transcript`,
    `Title: ${meeting.title}`,
    `Date: ${new Date(meeting.createdAt).toISOString()}`,
    `Platform: ${meeting.platform} | Language: ${meeting.language}`,
    `Duration: ${formatClock(meeting.durationSeconds)}`,
    "",
    "--- TRANSCRIPT ---",
    "",
  ];

  if (segments.length === 0) {
    lines.push("No finalized transcript segments were recorded.");
  } else {
    for (const seg of segments) {
      const label =
        seg.speakerId === null
          ? "Unknown speaker"
          : speakerMap.get(seg.speakerId) ?? defaultSpeakerDisplayName(seg.speakerId);
      lines.push(`[${formatClock(seg.startTime)} - ${formatClock(seg.endTime)}] ${label}: ${seg.text}`);
    }
  }

  return lines.join("\n");
}

function escapeCsvCell(value: string | null | undefined): string {
  const raw = value ?? "";
  if (/[",\n\r]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function formatTasksCsv(tasks: MeetingTask[]): string {
  const header = "ID,Title,Assignee,Deadline,Status,Confirmed,TimestampSeconds,CreatedAt";
  const rows = tasks.map((t) =>
    [
      t.id,
      t.title,
      t.assignee ?? "",
      t.deadline ?? "",
      t.status,
      t.isConfirmed ? "yes" : "no",
      t.timestampSeconds !== null ? String(t.timestampSeconds) : "",
      t.createdAt,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [header, ...rows].join("\r\n");
}

function parseTaskDueDate(task: MeetingTask): Date | null {
  if (task.dueDate) {
    const d = new Date(task.dueDate);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (!task.deadline) return null;
  const isoMatch = task.deadline.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    const d = new Date(`${isoMatch[1]}T09:00:00Z`);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const direct = Date.parse(task.deadline);
  if (!Number.isNaN(direct)) {
    return new Date(direct);
  }
  return null;
}

function formatIcsDateUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

/**
 * Generates an RFC 5545 ICS calendar file containing VEVENT entries for tasks
 * that have parseable date information.
 */
export function formatTasksIcs(tasks: MeetingTask[]): { ics: string; exportedCount: number } {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//VOXORA//Meeting Tasks//EN",
    "CALSCALE:GREGORIAN",
  ];

  let exportedCount = 0;
  const nowStamp = formatIcsDateUtc(new Date());

  for (const task of tasks) {
    if (task.status === "dismissed") continue;
    const due = parseTaskDueDate(task);
    if (!due) continue;

    const end = new Date(due.getTime() + 30 * 60 * 1000);
    exportedCount += 1;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${task.id}@voxora.app`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${formatIcsDateUtc(due)}`);
    lines.push(`DTEND:${formatIcsDateUtc(end)}`);
    lines.push(`SUMMARY:${escapeIcsText(task.title)}`);
    lines.push(
      `DESCRIPTION:${escapeIcsText(
        `Assignee: ${task.assignee ?? "Unassigned"} | Status: ${task.status}`,
      )}`,
    );
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return { ics: lines.join("\r\n"), exportedCount };
}

function buildPdfBuffer(
  title: string,
  subtitle: string,
  sections: Array<{ heading: string; lines: string[] }>,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(18).font("Helvetica-Bold").text(title);
    doc.moveDown(0.3);
    doc.fontSize(10).font("Helvetica").fillColor("#555555").text(subtitle);
    doc.moveDown(1);
    doc.fillColor("#111111");

    for (const section of sections) {
      doc.fontSize(13).font("Helvetica-Bold").text(section.heading);
      doc.moveDown(0.35);
      doc.fontSize(10.5).font("Helvetica");
      if (section.lines.length === 0) {
        doc.text("None.");
      } else {
        for (const line of section.lines) {
          doc.text(line, { paragraphGap: 4 });
        }
      }
      doc.moveDown(0.8);
    }

    doc.end();
  });
}

export async function generateMeetingSummaryPdf(meeting: MeetingRecord): Promise<Buffer> {
  const notes = meeting.notes;
  const sections = [
    {
      heading: "Summary",
      lines: [notes?.summary ?? "No summary available yet."],
    },
    {
      heading: "Decisions",
      lines:
        notes && notes.decisions.length > 0
          ? notes.decisions.map(
              (d) =>
                `• [${d.status.toUpperCase()}] ${d.text}${
                  d.timestamp !== null ? ` (${formatClock(d.timestamp)})` : ""
                }`,
            )
          : ["No decisions recorded."],
    },
    {
      heading: "Action Items",
      lines:
        notes && notes.actionItems.length > 0
          ? notes.actionItems.map(
              (a) =>
                `• ${a.task} — Assignee: ${a.assignee ?? "Unassigned"} | Deadline: ${
                  a.deadline ?? "Not specified"
                }${a.timestamp !== null ? ` @ ${formatClock(a.timestamp)}` : ""}`,
            )
          : ["No action items recorded."],
    },
  ];

  return buildPdfBuffer(
    `VOXORA Summary — ${meeting.title}`,
    `Date: ${new Date(meeting.createdAt).toUTCString()} | Duration: ${formatClock(
      meeting.durationSeconds,
    )} | Platform: ${meeting.platform}`,
    sections,
  );
}

export async function generateTranscriptPdf(
  meeting: MeetingRecord,
  segments: TranscriptSegment[],
  speakers: Speaker[],
): Promise<Buffer> {
  const speakerMap = new Map<number, string>();
  for (const s of speakers) speakerMap.set(s.speakerId, s.displayName);

  const lines =
    segments.length > 0
      ? segments.map((seg) => {
          const label =
            seg.speakerId === null
              ? "Unknown speaker"
              : speakerMap.get(seg.speakerId) ?? defaultSpeakerDisplayName(seg.speakerId);
          return `[${formatClock(seg.startTime)} - ${formatClock(seg.endTime)}] ${label}: ${seg.text}`;
        })
      : ["No finalized transcript segments recorded."];

  return buildPdfBuffer(
    `VOXORA Transcript — ${meeting.title}`,
    `Date: ${new Date(meeting.createdAt).toUTCString()} | Language: ${meeting.language}`,
    [{ heading: "Transcript", lines }],
  );
}

export async function generateBriefPdf(brief: MeetingBrief): Promise<Buffer> {
  return buildPdfBuffer(
    `VOXORA Meeting Brief — ${brief.topic}`,
    `Generated: ${new Date(brief.createdAt).toUTCString()}`,
    [
      { heading: "Briefing Summary", lines: [brief.summary] },
      {
        heading: "Earlier Decisions",
        lines: brief.previousDecisions.map(
          (d) => `• [${d.status.toUpperCase()}] ${d.text} (${d.meetingTitle})`,
        ),
      },
      {
        heading: "Unresolved Action Items",
        lines: brief.unresolvedTasks.map(
          (t) =>
            `• ${t.title} — Assignee: ${t.assignee ?? "Unassigned"} | Deadline: ${
              t.deadline ?? "None"
            }`,
        ),
      },
      { heading: "Open Questions", lines: brief.openQuestions.map((q) => `• ${q}`) },
      { heading: "Suggested Discussion Points", lines: brief.suggestedTopics.map((s) => `• ${s}`) },
    ],
  );
}
