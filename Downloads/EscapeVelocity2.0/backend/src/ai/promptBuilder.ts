import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import { defaultSpeakerDisplayName } from "../database";

export function formatTranscriptLines(
  segments: TranscriptSegment[],
  speakers: Speaker[]
): string[] {
  const speakerMap = new Map<number, string>();
  for (const speaker of speakers) {
    speakerMap.set(speaker.speakerId, speaker.displayName);
  }

  const sorted = [...segments].sort(
    (a, b) => a.startTime - b.startTime || a.endTime - b.endTime || a.id.localeCompare(b.id)
  );

  return sorted.map((segment) => {
    const speakerLabel =
      segment.speakerId === null || segment.speakerId === undefined
        ? "Unknown speaker"
        : speakerMap.get(segment.speakerId) ?? defaultSpeakerDisplayName(segment.speakerId);

    const start = Math.round(segment.startTime * 100) / 100;
    const end = Math.round(segment.endTime * 100) / 100;
    return `[${start}s - ${end}s] ${speakerLabel}: ${segment.text}`;
  });
}

/**
 * Splits formatted transcript lines into chronological chunks without truncating any segment.
 */
export function chunkTranscriptLines(lines: string[], maxCharsPerChunk: number): string[] {
  if (lines.length === 0) return [];
  const chunks: string[] = [];
  let currentLines: string[] = [];
  let currentLength = 0;

  for (const line of lines) {
    const lineCost = line.length + (currentLines.length > 0 ? 1 : 0);
    if (currentLines.length > 0 && currentLength + lineCost > maxCharsPerChunk) {
      chunks.push(currentLines.join("\n"));
      currentLines = [line];
      currentLength = line.length;
    } else {
      currentLines.push(line);
      currentLength += lineCost;
    }
  }

  if (currentLines.length > 0) {
    chunks.push(currentLines.join("\n"));
  }

  return chunks;
}

export function buildNotesSystemInstruction(): string {
  return [
    "You are a precise meeting notes extraction assistant for Vinxa.",
    "Return ONLY valid JSON matching the MeetingNotes schema: { summary, decisions, actionItems }.",
    "Strict accuracy rules:",
    "1. Summarize ONLY information explicitly present in the transcript. Never invent facts, owners, deadlines, or decisions.",
    "2. Classify every decision status carefully:",
    '   - "confirmed": explicitly agreed upon by participants.',
    '   - "proposed": suggested or floated as an option without explicit final agreement.',
    '   - "conditional": agreed only if a condition holds ("if X happens, we will Y").',
    '   - "unclear": discussed as a possible direction but outcome is ambiguous.',
    "3. Never treat a suggestion, brainstorm, or casual remark as a confirmed decision or commitment.",
    "4. For actionItems, set assignee to null unless a specific owner is explicitly named or clearly assigned (e.g., Speaker 1 or a spoken name).",
    "5. Set deadline to null unless a deadline or timeframe is explicitly stated in the transcript.",
    "6. Preserve uncertainty in wording rather than overstating certainty.",
    "7. Use numeric timestamps in seconds from meeting start (from the [start_s - end_s] markers) whenever supported by the transcript; otherwise null.",
    "8. If there are no decisions or no action items, return empty arrays [].",
  ].join("\n");
}

export function buildNotesUserPrompt(transcriptBlock: string, chunkMeta?: { index: number; total: number }): string {
  const header = chunkMeta
    ? `Analyze chronological transcript chunk ${chunkMeta.index + 1} of ${chunkMeta.total} and extract MeetingNotes JSON:`
    : "Analyze the following chronological meeting transcript and extract MeetingNotes JSON:";

  return `${header}\n\n${transcriptBlock}`;
}

export function buildConsolidationPrompt(chunkNotes: MeetingNotes[]): string {
  return [
    "Consolidate the following chronological chunk MeetingNotes JSON objects into a single unified MeetingNotes JSON.",
    "Rules:",
    "- Preserve all confirmed/proposed/conditional/unclear decision statuses accurately without upgrading uncertain items to confirmed.",
    "- Deduplicate overlapping decisions or action items across chunk boundaries.",
    "- Keep null assignees/deadlines as null; never invent missing fields.",
    "- Keep chronological flow in the unified summary.",
    "",
    JSON.stringify(chunkNotes, null, 2),
  ].join("\n");
}

export function buildRepairPrompt(malformedOutput: string, validationError: string): string {
  return [
    "Your previous JSON output failed schema validation.",
    `Validation error: ${validationError}`,
    "Fix the JSON structure so it strictly conforms to:",
    '{ "summary": string, "decisions": [{ "text": string, "timestamp": number | null, "status": "confirmed" | "proposed" | "conditional" | "unclear" }], "actionItems": [{ "task": string, "assignee": string | null, "deadline": string | null, "timestamp": number | null }] }',
    "Do NOT invent new facts, assignees, deadlines, or decisions. Return ONLY valid JSON.",
    "",
    "Malformed output to repair:",
    malformedOutput,
  ].join("\n");
}
