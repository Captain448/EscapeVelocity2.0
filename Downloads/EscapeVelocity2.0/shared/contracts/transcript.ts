export interface TranscriptSegment {
  id: string;                 // Stable server-generated UUID
  meetingId: string;
  speakerId: number | null;   // Provider diarization ID; may be null
  text: string;
  startTime: number;          // Seconds from start of meeting
  endTime: number;            // Seconds from start of meeting
  isFinal: boolean;
}

export interface Speaker {
  speakerId: number;
  displayName: string;        // Default: "Speaker 1", etc.
}
