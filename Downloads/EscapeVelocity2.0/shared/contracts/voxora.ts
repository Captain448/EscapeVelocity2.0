import type { MeetingPlatform } from "./meeting";

export type TaskStatus = "pending" | "in_progress" | "completed" | "dismissed";

export interface MeetingTask {
  id: string;
  meetingId: string;
  title: string;
  assignee: string | null;
  deadline: string | null;
  dueDate: string | null;
  status: TaskStatus;
  isConfirmed: boolean;
  confidence: number | null;
  sourceSegmentId: string | null;
  timestampSeconds: number | null;
  createdAt: string;
  updatedAt: string;
}

export type TrackedDecisionStatus =
  | "proposed"
  | "confirmed"
  | "conditional"
  | "pending"
  | "rejected";

export interface DecisionHistoryEntry {
  status: TrackedDecisionStatus;
  changedAt: string;
  note?: string;
}

export interface TrackedDecision {
  id: string;
  meetingId: string;
  text: string;
  context: string | null;
  status: TrackedDecisionStatus;
  timestampSeconds: number | null;
  history: DecisionHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface TranscriptCitation {
  segmentId: string;
  speakerLabel: string;
  startTime: number;
  excerpt: string;
}

export interface MeetingChatMessage {
  id: string;
  meetingId: string;
  role: "user" | "assistant";
  content: string;
  citations: TranscriptCitation[];
  createdAt: string;
}

export interface MeetingTranslation {
  id: string;
  meetingId: string;
  segmentId: string;
  sourceLanguage: string;
  targetLanguage: string;
  translatedText: string;
  createdAt: string;
}

export type EmailTone = "professional" | "concise" | "friendly" | "executive";

export interface FollowUpEmail {
  id: string;
  meetingId: string;
  tone: EmailTone;
  subject: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemorySourceReference {
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  platform: MeetingPlatform;
  speakerLabel: string;
  startTime: number | null;
  excerpt: string;
}

export interface MemoryQueryResult {
  answer: string;
  sources: MemorySourceReference[];
  recurringTopics: string[];
  unresolvedTasks: MeetingTask[];
}

export interface MeetingBrief {
  id: string;
  topic: string;
  summary: string;
  previousDecisions: Array<{
    meetingId: string;
    meetingTitle: string;
    text: string;
    status: TrackedDecisionStatus;
    timestampSeconds: number | null;
  }>;
  unresolvedTasks: MeetingTask[];
  openQuestions: string[];
  suggestedTopics: string[];
  sourceMeetings: Array<{
    meetingId: string;
    title: string;
    createdAt: string;
  }>;
  createdAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string | null;
  createdAt: string;
}

export interface AnonymousSessionInfo {
  sessionId: string;
  expiresAt: string;
  retentionDays: number;
  claimed: boolean;
}

export interface DashboardOverview {
  totalMeetings: number;
  totalDurationSeconds: number;
  pendingActionItems: number;
  completedActionItems: number;
  totalDecisions: number;
  confirmedDecisions: number;
}
