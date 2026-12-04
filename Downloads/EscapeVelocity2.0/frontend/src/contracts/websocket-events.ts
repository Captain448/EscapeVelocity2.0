import type { MeetingPlatform, RecordingSourceMode } from "./meeting";
import type { MeetingNotes } from "./notes";
import type { TranscriptSegment } from "./transcript";

export interface AudioStartMessage {
  type: "audio.start";
  meetingId: string;
  audio: {
    mimeType: string; // Actual MediaRecorder output MIME type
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

export type ClientControlMessage =
  | AudioStartMessage
  | AudioStopMessage
  | AudioPauseMessage
  | AudioResumeMessage;

export interface ServerEvent<T = unknown> {
  type: string;
  meetingId: string;
  payload?: T;
  message?: string;
  code?: string;
}

export type RecordingLifecycleStatus =
  | "connecting"
  | "recording"
  | "paused"
  | "finalizing"
  | "completed"
  | "error";

export interface RecordingStatusPayload {
  status: RecordingLifecycleStatus;
}

export interface TranscriptEventPayload {
  segment: TranscriptSegment;
}

export interface MeetingTranscriptReadyPayload {
  segmentCount: number;
}

export interface MeetingNotesGeneratingPayload {
  status: "generating_notes";
}

export interface MeetingCompletedPayload {
  shareUrl: string;
  notes: MeetingNotes;
}

export interface MeetingSummaryFailedPayload {
  message: string;
  transcriptAvailable: true;
}

export interface MeetingErrorPayload {
  code: string;
  message: string;
  recoverable: boolean;
}

export type VinxaServerEvent =
  | ServerEvent<RecordingStatusPayload> & { type: "recording.status" }
  | ServerEvent<TranscriptEventPayload> & { type: "transcript.interim" }
  | ServerEvent<TranscriptEventPayload> & { type: "transcript.final" }
  | ServerEvent<MeetingTranscriptReadyPayload> & { type: "meeting.transcript_ready" }
  | ServerEvent<MeetingNotesGeneratingPayload> & { type: "meeting.notes_generating" }
  | ServerEvent<MeetingCompletedPayload> & { type: "meeting.completed" }
  | ServerEvent<MeetingSummaryFailedPayload> & { type: "meeting.summary_failed" }
  | ServerEvent<MeetingErrorPayload> & { type: "meeting.error" };
