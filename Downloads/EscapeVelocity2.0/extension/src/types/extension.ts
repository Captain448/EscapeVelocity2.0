import type { MeetingPlatform, MeetingStatus, RecordingSourceMode } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import type { RecordingStatus } from "../../../shared/contracts/websocket-events";

export type ExtensionRecordingPhase =
  | "idle"
  | "awaiting_gesture"
  | "connecting"
  | "recording"
  | "paused"
  | "finalizing"
  | "completed"
  | "summary_failed"
  | "error";

export interface ExtensionSettings {
  apiUrl: string;
  wsUrl: string;
  webUrl: string;
  sourceMode: RecordingSourceMode;
  language: string;
  translationTargetLanguage: string | null;
  consentConfirmed: boolean;
}

export interface LiveActionPreview {
  title: string;
  assignee: string | null;
  deadline: string | null;
  timestampSeconds: number | null;
}

export interface ExtensionRecordingState {
  phase: ExtensionRecordingPhase;
  meetingId: string | null;
  meetingTitle: string | null;
  platform: MeetingPlatform;
  sourceMode: RecordingSourceMode;
  language: string;
  tabId: number | null;
  startedAt: number | null;
  recordingStatus: RecordingStatus | null;
  meetingStatus: MeetingStatus | null;
  interimSegment: TranscriptSegment | null;
  finalSegments: TranscriptSegment[];
  liveActions: LiveActionPreview[];
  notes: MeetingNotes | null;
  shareUrl: string | null;
  error: string | null;
  chunkCount: number;
}

export type ExtensionRuntimeMessage =
  | { type: "VOXORA_GET_STATE" }
  | { type: "VOXORA_UPDATE_SETTINGS"; settings: Partial<ExtensionSettings> }
  | {
      type: "VOXORA_WIDGET_START_REQUEST";
      title?: string;
      platform?: MeetingPlatform;
      sourceMode?: RecordingSourceMode;
    }
  | {
      type: "VOXORA_POPUP_START_CAPTURE";
      tabId: number;
      streamId?: string;
      title?: string;
      platform: MeetingPlatform;
      sourceMode: RecordingSourceMode;
      language: string;
      translationTargetLanguage: string | null;
    }
  | { type: "VOXORA_PAUSE_RECORDING" }
  | { type: "VOXORA_RESUME_RECORDING" }
  | { type: "VOXORA_STOP_RECORDING" }
  | { type: "VOXORA_RESET_STATE" }
  | { type: "VOXORA_STATE_BROADCAST"; state: ExtensionRecordingState }
  | {
      type: "OFFSCREEN_START";
      meetingId: string;
      streamId?: string;
      sourceMode: RecordingSourceMode;
      language: string;
      translationTargetLanguage: string | null;
      platform: MeetingPlatform;
      wsUrl: string;
    }
  | { type: "OFFSCREEN_PAUSE" }
  | { type: "OFFSCREEN_RESUME" }
  | { type: "OFFSCREEN_STOP" }
  | { type: "OFFSCREEN_EVENT"; event: OffscreenToBackgroundEvent };

export type OffscreenToBackgroundEvent =
  | { type: "OFFSCREEN_READY" }
  | { type: "OFFSCREEN_RECORDING_STARTED"; mimeType: string }
  | { type: "OFFSCREEN_PAUSED" }
  | { type: "OFFSCREEN_RESUMED" }
  | { type: "OFFSCREEN_CHUNK_SENT"; chunkCount: number }
  | { type: "OFFSCREEN_INTERIM"; segment: TranscriptSegment }
  | { type: "OFFSCREEN_FINAL"; segment: TranscriptSegment }
  | { type: "OFFSCREEN_ACTION_DETECTED"; action: LiveActionPreview }
  | { type: "OFFSCREEN_STATUS"; recordingStatus: RecordingStatus; meetingStatus?: MeetingStatus }
  | { type: "OFFSCREEN_COMPLETED"; notes: MeetingNotes; shareUrl: string }
  | { type: "OFFSCREEN_SUMMARY_FAILED"; message: string }
  | { type: "OFFSCREEN_ERROR"; message: string; recoverable: boolean };

export function detectMeetingPlatformFromUrl(url: string): MeetingPlatform | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === "meet.google.com") return "google_meet";
    if (host === "zoom.us" || host.endsWith(".zoom.us")) return "zoom_web";
    if (host === "teams.microsoft.com" || host === "teams.live.com") return "teams_web";
    return null;
  } catch {
    return null;
  }
}

export function formatPlatformLabel(platform: MeetingPlatform): string {
  switch (platform) {
    case "google_meet":
      return "Google Meet";
    case "zoom_web":
      return "Zoom Web";
    case "teams_web":
      return "Microsoft Teams";
    case "microphone":
      return "Microphone";
    case "browser_tab":
      return "Browser Tab";
    default:
      return "Web Meeting";
  }
}
