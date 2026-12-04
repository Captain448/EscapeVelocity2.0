import type { Speaker, TranscriptSegment } from "./transcript";

export interface MeetingDecision {
  text: string;
  timestamp: number | null;
  status: "confirmed" | "proposed" | "conditional" | "unclear";
}

export interface MeetingActionItem {
  task: string;
  assignee: string | null;
  deadline: string | null;
  timestamp: number | null;
}

export interface MeetingNotes {
  summary: string;
  decisions: MeetingDecision[];
  actionItems: MeetingActionItem[];
}

export interface PublicMeetingPayload {
  title: string;
  createdAt: string;
  duration: number | null;
  segments: TranscriptSegment[];
  speakers: Speaker[];
  notes: MeetingNotes | null;
}
