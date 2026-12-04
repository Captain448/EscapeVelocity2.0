import { z } from "zod";
import type { MeetingPlatform, MeetingStatus, RecordingSourceMode } from "../../../shared/contracts/meeting";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import { ValidationError } from "../errors";
import type { CreateMeetingExtendedInput } from "./types";

export const MEETING_STATUSES = [
  "created",
  "recording",
  "finalizing",
  "transcript_ready",
  "generating_notes",
  "completed",
  "summary_failed",
  "error",
] as const satisfies readonly MeetingStatus[];

export const MEETING_PLATFORMS = [
  "google_meet",
  "zoom_web",
  "teams_web",
  "browser_tab",
  "microphone",
  "other",
] as const satisfies readonly MeetingPlatform[];

export const RECORDING_SOURCE_MODES = [
  "microphone",
  "tab",
  "combined",
] as const satisfies readonly RecordingSourceMode[];

export const uuidSchema = z.string().uuid("Must be a valid UUID");

export const meetingStatusSchema = z.enum(MEETING_STATUSES);
export const meetingPlatformSchema = z.enum(MEETING_PLATFORMS);
export const recordingSourceModeSchema = z.enum(RECORDING_SOURCE_MODES);

export const createMeetingInputSchema = z
  .object({
    title: z.string().max(200, "Title must be 200 characters or fewer").optional(),
    platform: meetingPlatformSchema.optional(),
    sourceMode: recordingSourceModeSchema.optional(),
    language: z.string().trim().min(2).max(20).optional(),
    translationTargetLanguage: z.string().trim().min(2).max(20).nullable().optional(),
    userId: uuidSchema.nullable().optional(),
    workspaceId: uuidSchema.nullable().optional(),
    anonymousSessionId: uuidSchema.nullable().optional(),
  })
  .optional()
  .default({});

export const transcriptSegmentSchema = z
  .object({
    id: uuidSchema,
    meetingId: uuidSchema,
    speakerId: z.number().int().min(0).nullable(),
    text: z.string().trim().min(1, "Transcript segment text cannot be empty"),
    startTime: z.number().finite().min(0, "startTime must be >= 0"),
    endTime: z.number().finite().min(0, "endTime must be >= 0"),
    isFinal: z.boolean(),
  })
  .refine((seg) => seg.endTime >= seg.startTime, {
    message: "endTime must be greater than or equal to startTime",
    path: ["endTime"],
  });

export const speakerSchema = z.object({
  speakerId: z.number().int().min(0, "speakerId must be a non-negative integer"),
  displayName: z
    .string()
    .trim()
    .min(1, "Speaker displayName cannot be empty")
    .max(100, "Speaker displayName must be 100 characters or fewer"),
});

export function validateUuid(value: unknown, fieldName = "id"): string {
  const result = uuidSchema.safeParse(value);
  if (!result.success) {
    throw new ValidationError(`Invalid ${fieldName}: must be a valid UUID`, result.error.flatten());
  }
  return result.data;
}

export function validateCreateMeetingInput(input: CreateMeetingExtendedInput | undefined): {
  title: string;
  platform: MeetingPlatform;
  sourceMode: RecordingSourceMode;
  language: string;
  translationTargetLanguage: string | null;
  userId: string | null;
  workspaceId: string | null;
  anonymousSessionId: string | null;
} {
  const result = createMeetingInputSchema.safeParse(input);
  if (!result.success) {
    throw new ValidationError("Invalid createMeeting input", result.error.flatten());
  }
  const trimmed = result.data.title?.trim();
  const sourceMode = result.data.sourceMode ?? "tab";
  const platform =
    result.data.platform ?? (sourceMode === "microphone" ? "microphone" : "browser_tab");
  return {
    title: trimmed && trimmed.length > 0 ? trimmed : "Untitled meeting",
    platform,
    sourceMode,
    language: result.data.language ?? "en",
    translationTargetLanguage: result.data.translationTargetLanguage ?? null,
    userId: result.data.userId ?? null,
    workspaceId: result.data.workspaceId ?? null,
    anonymousSessionId: result.data.anonymousSessionId ?? null,
  };
}

export function validateMeetingStatus(status: unknown): MeetingStatus {
  const result = meetingStatusSchema.safeParse(status);
  if (!result.success) {
    throw new ValidationError(
      `Invalid meeting status. Expected one of: ${MEETING_STATUSES.join(", ")}`,
      result.error.flatten()
    );
  }
  return result.data;
}

export function validateFinalTranscriptSegment(segment: TranscriptSegment): TranscriptSegment {
  const result = transcriptSegmentSchema.safeParse(segment);
  if (!result.success) {
    throw new ValidationError("Invalid transcript segment", result.error.flatten());
  }
  if (!result.data.isFinal) {
    throw new ValidationError(
      "Only finalized transcript segments can be persisted; interim segments must not be saved."
    );
  }
  return {
    ...result.data,
    text: segment.text.trim(),
  };
}

export function validateSpeaker(speaker: Speaker): Speaker {
  const result = speakerSchema.safeParse(speaker);
  if (!result.success) {
    throw new ValidationError("Invalid speaker", result.error.flatten());
  }
  return result.data;
}

export function defaultSpeakerDisplayName(speakerId: number): string {
  return `Speaker ${speakerId + 1}`;
}
