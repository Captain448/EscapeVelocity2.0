import type { MeetingStatus } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";

/**
 * Agreed backend service interface between Developer 2 (transcription/lifecycle)
 * and Developer 3 (database/AI/sharing).
 */
export interface MeetingPersistenceService {
  createMeeting(input: { title?: string }): Promise<{ meetingId: string; title: string }>;
  setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void>;
  saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void>;
  saveSpeaker(meetingId: string, speaker: Speaker): Promise<void>;
  getFinalTranscript(
    meetingId: string,
  ): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }>;
  generateAndSaveNotes(
    meetingId: string,
  ): Promise<{ notes: MeetingNotes; shareUrl: string }>;
  /**
   * Optional status lookup helper for validating meeting existence/state on audio.start.
   * When omitted, setMeetingStatus() is relied upon to reject unknown/invalid meetings.
   */
  getMeetingStatus?(meetingId: string): Promise<MeetingStatus | null>;
}
