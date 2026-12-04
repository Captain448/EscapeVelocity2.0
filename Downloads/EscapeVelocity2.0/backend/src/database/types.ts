import type { MeetingPlatform, MeetingStatus, RecordingSourceMode } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";

export interface MeetingRow {
  id: string;
  title: string;
  status: MeetingStatus;
  platform?: MeetingPlatform;
  source_mode?: RecordingSourceMode;
  language?: string;
  translation_target_language?: string | null;
  user_id?: string | null;
  workspace_id?: string | null;
  anonymous_session_id?: string | null;
  created_at: string;
  ended_at: string | null;
  duration_seconds: number | string | null;
  share_token: string | null;
  share_revoked_at: string | null;
  notes_json: MeetingNotes | null;
  deleted_at?: string | null;
}

export interface SpeakerRow {
  id: string;
  meeting_id: string;
  speaker_id: number;
  display_name: string;
}

export interface TranscriptSegmentRow {
  id: string;
  meeting_id: string;
  speaker_id: number | null;
  text: string;
  start_time: number | string;
  end_time: number | string;
  created_at: string;
}

export interface MeetingRecord {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  platform: MeetingPlatform;
  sourceMode: RecordingSourceMode;
  language: string;
  translationTargetLanguage: string | null;
  userId: string | null;
  workspaceId: string | null;
  anonymousSessionId: string | null;
  createdAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  shareToken: string | null;
  shareRevokedAt: string | null;
  notes: MeetingNotes | null;
  deletedAt: string | null;
}

export interface MeetingTranscriptResult {
  segments: TranscriptSegment[];
  speakers: Speaker[];
}

export interface CreateMeetingExtendedInput {
  title?: string;
  platform?: MeetingPlatform;
  sourceMode?: RecordingSourceMode;
  language?: string;
  translationTargetLanguage?: string | null;
  userId?: string | null;
  workspaceId?: string | null;
  anonymousSessionId?: string | null;
}

export interface ListMeetingsFilter {
  search?: string;
  platform?: MeetingPlatform;
  dateFrom?: string;
  dateTo?: string;
  userId?: string | null;
  anonymousSessionId?: string | null;
  limit?: number;
}
