import type { MeetingPlatform, RecordingSourceMode } from "./meeting";
import type { MeetingNotes } from "./notes";

export interface AudioStartMessage {
  type: "audio.start";
  meetingId: string;
  audio: {
    mimeType: string;          // Actual MediaRecorder output MIME type
    sourceMode: RecordingSourceMode;
    sampleRate?: number;
    channels?: number;
    language?: string;
    translationTargetLanguage?: string | null;
    platform?: MeetingPlatform;
  };
}

export interface AudioStopMessage {
  type: "audio.stop";
  meetingId: string;
}

export interface AudioPauseMessage {
  type: "audio.pause";
  meetingId: string;
}

export interface AudioResumeMessage {
  type: "audio.resume";
  meetingId: string;
}

export interface ServerEvent<T = unknown> {
  type: string;
  meetingId: string;
  payload?: T;
  message?: string;
  code?: string;
}

export type RecordingStatus =
  | "connecting"
  | "recording"
  | "paused"
  | "finalizing"
  | "completed"
  | "error";

export interface MeetingCompletedPayload {
  shareUrl: string;
  notes: MeetingNotes;
}
