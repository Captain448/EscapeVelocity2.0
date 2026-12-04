import { randomUUID } from "node:crypto";
import type { MeetingStatus } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import type { MeetingPersistenceService } from "./meeting-service.interface";

interface StoredMeeting {
  meetingId: string;
  title: string;
  status: MeetingStatus;
  segmentsById: Map<string, TranscriptSegment>;
  segmentOrder: string[];
  speakersById: Map<number, Speaker>;
  notes: MeetingNotes | null;
  shareUrl: string | null;
}

export interface InMemoryMeetingServiceOptions {
  failNotesGeneration?: boolean;
  shareBaseUrl?: string;
}

/**
 * In-memory mock of Developer 3's meeting/database/AI service functions.
 * Used for independent development and automated testing before Supabase/Gemini integration.
 */
export class InMemoryMeetingService implements MeetingPersistenceService {
  private readonly meetings = new Map<string, StoredMeeting>();
  private failNotesGeneration: boolean;
  private readonly shareBaseUrl: string;

  constructor(options: InMemoryMeetingServiceOptions = {}) {
    this.failNotesGeneration = options.failNotesGeneration ?? false;
    this.shareBaseUrl = options.shareBaseUrl ?? "http://localhost:3000/share";
  }

  setFailNotesGeneration(shouldFail: boolean): void {
    this.failNotesGeneration = shouldFail;
  }

  async createMeeting(input: {
    title?: string;
  }): Promise<{ meetingId: string; title: string }> {
    const meetingId = randomUUID();
    const title = input.title?.trim() || "Untitled Meeting";
    this.meetings.set(meetingId, {
      meetingId,
      title,
      status: "created",
      segmentsById: new Map(),
      segmentOrder: [],
      speakersById: new Map(),
      notes: null,
      shareUrl: null,
    });
    return { meetingId, title };
  }

  async getMeetingStatus(meetingId: string): Promise<MeetingStatus | null> {
    return this.meetings.get(meetingId)?.status ?? null;
  }

  async setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void> {
    const meeting = this.meetings.get(meetingId);
    if (!meeting) {
      throw new Error(`Meeting not found: ${meetingId}`);
    }
    meeting.status = status;
  }

  async saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void> {
    const meeting = this.meetings.get(segment.meetingId);
    if (!meeting) {
      throw new Error(`Meeting not found: ${segment.meetingId}`);
    }
    if (!meeting.segmentsById.has(segment.id)) {
      meeting.segmentOrder.push(segment.id);
    }
    meeting.segmentsById.set(segment.id, { ...segment });
  }

  async saveSpeaker(meetingId: string, speaker: Speaker): Promise<void> {
    const meeting = this.meetings.get(meetingId);
    if (!meeting) {
      throw new Error(`Meeting not found: ${meetingId}`);
    }
    meeting.speakersById.set(speaker.speakerId, { ...speaker });
  }

  async getFinalTranscript(
    meetingId: string,
  ): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }> {
    const meeting = this.meetings.get(meetingId);
    if (!meeting) {
      throw new Error(`Meeting not found: ${meetingId}`);
    }
    const segments = meeting.segmentOrder
      .map((id) => meeting.segmentsById.get(id))
      .filter((seg): seg is TranscriptSegment => Boolean(seg))
      .sort((a, b) => a.startTime - b.startTime);

    const speakers = Array.from(meeting.speakersById.values()).sort(
      (a, b) => a.speakerId - b.speakerId,
    );

    return { segments, speakers };
  }

  async generateAndSaveNotes(
    meetingId: string,
  ): Promise<{ notes: MeetingNotes; shareUrl: string }> {
    const meeting = this.meetings.get(meetingId);
    if (!meeting) {
      throw new Error(`Meeting not found: ${meetingId}`);
    }

    if (this.failNotesGeneration) {
      throw new Error("Simulated notes generation failure");
    }

    const { segments } = await this.getFinalTranscript(meetingId);
    const notes: MeetingNotes = {
      summary:
        segments.length > 0
          ? `Mock summary generated from ${segments.length} transcript segment(s).`
          : "No speech was transcribed during this recording.",
      decisions: [],
      actionItems: [],
    };
    const shareToken = randomUUID().replace(/-/g, "");
    const shareUrl = `${this.shareBaseUrl}/${shareToken}`;
    meeting.notes = notes;
    meeting.shareUrl = shareUrl;
    return { notes, shareUrl };
  }
}
