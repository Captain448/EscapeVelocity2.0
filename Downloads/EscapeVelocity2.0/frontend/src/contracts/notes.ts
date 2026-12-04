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
