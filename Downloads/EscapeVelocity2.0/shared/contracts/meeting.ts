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

export interface MeetingSummaryItem {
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
  pendingTaskCount: number;
  completedTaskCount: number;
  decisionCount: number;
}
