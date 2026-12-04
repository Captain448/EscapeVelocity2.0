import type { MeetingStatus } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import { generateAndSaveNotes } from "../ai";
import {
  createMeeting,
  getFinalTranscript,
  getMeetingById,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
} from "../database";
import type { MeetingPersistenceService } from "./meeting-service.interface";

/**
 * Production MeetingPersistenceService backed by Developer 3's Supabase
 * database repositories and Gemini AI notes generation service.
 */
export class SupabaseMeetingService implements MeetingPersistenceService {
  createMeeting(input: { title?: string }): Promise<{ meetingId: string; title: string }> {
    return createMeeting(input);
  }

  setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void> {
    return setMeetingStatus(meetingId, status);
  }

  saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void> {
    return saveFinalTranscriptSegment(segment);
  }

  saveSpeaker(meetingId: string, speaker: Speaker): Promise<void> {
    return saveSpeaker(meetingId, speaker);
  }

  getFinalTranscript(
    meetingId: string,
  ): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }> {
    return getFinalTranscript(meetingId);
  }

  generateAndSaveNotes(
    meetingId: string,
  ): Promise<{ notes: MeetingNotes; shareUrl: string }> {
    return generateAndSaveNotes(meetingId);
  }

  async getMeetingStatus(meetingId: string): Promise<MeetingStatus | null> {
    const meeting = await getMeetingById(meetingId);
    return meeting ? meeting.status : null;
  }
}
