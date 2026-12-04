import type { MeetingNotes } from "./notes";
import type { Speaker, TranscriptSegment } from "./transcript";

export type RecordingSourceMode = "microphone" | "tab" | "combined";

export type MeetingPlatform =
  | "google_meet"
  | "zoom_web"
  | "teams_web"
  | "browser_tab"
  | "microphone"
  | "other";

export type MeetingStatus =
  | "created"
  | "recording"
  | "finalizing"
  | "transcript_ready"
  | "generating_notes"
  | "completed"
  | "summary_failed"
  | "error";

export interface CreateMeetingRequest {
  title?: string;
  platform?: MeetingPlatform;
  sourceMode?: RecordingSourceMode;
  language?: string;
  translationTargetLanguage?: string | null;
}

export interface CreateMeetingResponse {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  platform?: MeetingPlatform;
  sourceMode?: RecordingSourceMode;
  language?: string;
}

export interface MeetingMetadataResponse {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  platform?: MeetingPlatform;
  sourceMode?: RecordingSourceMode;
  language?: string;
  translationTargetLanguage?: string | null;
  createdAt?: string;
  endedAt?: string | null;
  duration?: number | null;
  durationSeconds?: number | null;
  shareUrl?: string | null;
}

export interface MeetingListItem {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  platform: MeetingPlatform;
  sourceMode: RecordingSourceMode;
  language: string;
  createdAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  shareUrl: string | null;
  summaryPreview: string | null;
  decisionCount: number;
  actionItemCount: number;
}

export interface MeetingTranscriptResponse {
  meetingId: string;
  segments: TranscriptSegment[];
  speakers: Speaker[];
}

export interface MeetingNotesResponse {
  meetingId: string;
  status: MeetingStatus;
  notes: MeetingNotes | null;
  shareUrl: string | null;
}

export interface PublicMeetingPayload {
  title: string;
  createdAt: string;
  duration: number | null;
  segments: TranscriptSegment[];
  speakers: Speaker[];
  notes: MeetingNotes | null;
}
