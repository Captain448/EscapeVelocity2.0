import { z } from "zod";
import type { MeetingNotes } from "../../../shared/contracts/notes";

export const DECISION_STATUSES = [
  "confirmed",
  "proposed",
  "conditional",
  "unclear",
] as const;

const nullableTrimmedString = z.preprocess((value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  }
  return value;
}, z.string().min(1).nullable());

const nullableNonNegativeTimestamp = z.preprocess((value) => {
  if (value === null || value === undefined || value === "") return null;
  return value;
}, z.number().finite().min(0).nullable());

export const meetingDecisionSchema = z.object({
  text: z.string().trim().min(1, "Decision text must not be empty"),
  timestamp: nullableNonNegativeTimestamp,
  status: z.enum(DECISION_STATUSES),
});

export const meetingActionItemSchema = z.object({
  task: z.string().trim().min(1, "Action item task must not be empty"),
  assignee: nullableTrimmedString,
  deadline: nullableTrimmedString,
  timestamp: nullableNonNegativeTimestamp,
});

export const meetingNotesSchema = z.object({
  summary: z.string().trim().min(1, "Summary must not be empty"),
  decisions: z.array(meetingDecisionSchema),
  actionItems: z.array(meetingActionItemSchema),
});

function extractJsonPayload(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}

export function parseAndValidateMeetingNotes(
  rawText: string
): { success: true; data: MeetingNotes } | { success: false; error: string } {
  const jsonText = extractJsonPayload(rawText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      success: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : "Unknown parse error"}`,
    };
  }

  const validation = meetingNotesSchema.safeParse(parsed);
  if (!validation.success) {
    return {
      success: false,
      error: `Schema validation failed: ${JSON.stringify(validation.error.flatten().fieldErrors)}`,
    };
  }

  return {
    success: true,
    data: validation.data,
  };
}
