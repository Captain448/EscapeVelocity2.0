import type {
  AnonymousSessionInfo,
  CreateMeetingRequest,
  CreateMeetingResponse,
  DashboardOverview,
  EmailTone,
  FollowUpEmail,
  MeetingBrief,
  MeetingChatMessage,
  MeetingListItem,
  MeetingMetadataResponse,
  MeetingNotesResponse,
  MeetingPlatform,
  MeetingTask,
  MeetingTranscriptResponse,
  MeetingTranslation,
  MemoryQueryResult,
  PublicMeetingPayload,
  TaskStatus,
  TrackedDecision,
  TrackedDecisionStatus,
  UserProfile,
} from "@/contracts";
import { buildIdentityHeaders } from "@/lib/auth/session";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = configured && configured.length > 0 ? configured : "http://localhost:4000";
  return base.replace(/\/+$/, "");
}

export function getWsUrl(): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (configured && configured.length > 0) {
    const clean = configured.replace(/\/+$/, "");
    return clean.endsWith("/ws") ? clean : `${clean}/ws`;
  }
  const apiBase = getApiBaseUrl();
  const wsBase = apiBase.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
  return `${wsBase}/ws`;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...buildIdentityHeaders(),
        ...(init?.headers || {}),
      },
      cache: "no-store",
    });
  } catch (err) {
    throw new ApiError(
      0,
      err instanceof Error
        ? `Unable to reach backend at ${getApiBaseUrl()}: ${err.message}`
        : `Unable to reach backend at ${getApiBaseUrl()}`
    );
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { message?: string; error?: string };
      message = data.message || data.error || message;
    } catch {
      // Ignore non-JSON error body.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

// --- Meetings ---
export async function createMeeting(
  input: CreateMeetingRequest
): Promise<CreateMeetingResponse> {
  return fetchJson<CreateMeetingResponse>("/api/meetings", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listMeetings(filter?: {
  search?: string;
  platform?: MeetingPlatform | "";
  dateFrom?: string;
  dateTo?: string;
}): Promise<MeetingListItem[]> {
  const params = new URLSearchParams();
  if (filter?.search) params.set("search", filter.search);
  if (filter?.platform) params.set("platform", filter.platform);
  if (filter?.dateFrom) params.set("dateFrom", filter.dateFrom);
  if (filter?.dateTo) params.set("dateTo", filter.dateTo);
  const qs = params.toString();
  const res = await fetchJson<{ meetings: MeetingListItem[] }>(
    `/api/meetings${qs ? `?${qs}` : ""}`
  );
  return res.meetings;
}

export async function getMeeting(
  meetingId: string
): Promise<MeetingMetadataResponse> {
  return fetchJson<MeetingMetadataResponse>(
    `/api/meetings/${encodeURIComponent(meetingId)}`
  );
}

export async function updateMeeting(
  meetingId: string,
  patch: { title?: string; language?: string; translationTargetLanguage?: string | null }
): Promise<MeetingMetadataResponse> {
  return fetchJson<MeetingMetadataResponse>(
    `/api/meetings/${encodeURIComponent(meetingId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    }
  );
}

export async function deleteMeeting(meetingId: string): Promise<void> {
  await fetchJson(`/api/meetings/${encodeURIComponent(meetingId)}`, {
    method: "DELETE",
  });
}

export async function getMeetingTranscript(
  meetingId: string
): Promise<MeetingTranscriptResponse> {
  return fetchJson<MeetingTranscriptResponse>(
    `/api/meetings/${encodeURIComponent(meetingId)}/transcript`
  );
}

export async function getMeetingNotes(
  meetingId: string
): Promise<MeetingNotesResponse> {
  return fetchJson<MeetingNotesResponse>(
    `/api/meetings/${encodeURIComponent(meetingId)}/notes`
  );
}

export async function retryMeetingNotes(
  meetingId: string
): Promise<MeetingNotesResponse> {
  return fetchJson<MeetingNotesResponse>(
    `/api/meetings/${encodeURIComponent(meetingId)}/notes/retry`,
    { method: "POST" }
  );
}

export async function revokeMeetingShare(meetingId: string): Promise<void> {
  await fetchJson(`/api/meetings/${encodeURIComponent(meetingId)}/share/revoke`, {
    method: "POST",
  });
}

export async function getMeetingQr(
  meetingId: string
): Promise<{ shareUrl: string; qrDataUrl: string }> {
  return fetchJson(`/api/meetings/${encodeURIComponent(meetingId)}/qr`);
}

export async function getSharedMeeting(
  token: string
): Promise<PublicMeetingPayload | null> {
  const url = `${getApiBaseUrl()}/api/share/${encodeURIComponent(token)}`;
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store" });
  } catch (err) {
    throw new ApiError(
      0,
      err instanceof Error
        ? `Unable to reach backend at ${getApiBaseUrl()}: ${err.message}`
        : `Unable to reach backend at ${getApiBaseUrl()}`
    );
  }

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    let message = `Failed to load shared notes (${response.status})`;
    try {
      const data = (await response.json()) as { message?: string; error?: string };
      message = data.message || data.error || message;
    } catch {
      // Ignore non-JSON error body.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as PublicMeetingPayload;
}

// --- Dashboard & Intelligence ---
export async function getDashboardOverview(): Promise<DashboardOverview> {
  return fetchJson<DashboardOverview>("/api/dashboard/overview");
}

export async function listTasks(filter?: {
  meetingId?: string;
  status?: TaskStatus;
}): Promise<MeetingTask[]> {
  const params = new URLSearchParams();
  if (filter?.meetingId) params.set("meetingId", filter.meetingId);
  if (filter?.status) params.set("status", filter.status);
  const qs = params.toString();
  const res = await fetchJson<{ tasks: MeetingTask[] }>(`/api/tasks${qs ? `?${qs}` : ""}`);
  return res.tasks;
}

export async function createTask(input: {
  meetingId: string;
  title: string;
  assignee?: string | null;
  deadline?: string | null;
}): Promise<MeetingTask> {
  const res = await fetchJson<{ task: MeetingTask }>("/api/tasks", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.task;
}

export async function updateTask(
  taskId: string,
  patch: Partial<{
    title: string;
    assignee: string | null;
    deadline: string | null;
    status: TaskStatus;
    isConfirmed: boolean;
  }>
): Promise<MeetingTask> {
  const res = await fetchJson<{ task: MeetingTask }>(
    `/api/tasks/${encodeURIComponent(taskId)}`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return res.task;
}

export async function listDecisions(filter?: {
  meetingId?: string;
  status?: TrackedDecisionStatus;
}): Promise<TrackedDecision[]> {
  const params = new URLSearchParams();
  if (filter?.meetingId) params.set("meetingId", filter.meetingId);
  if (filter?.status) params.set("status", filter.status);
  const qs = params.toString();
  const res = await fetchJson<{ decisions: TrackedDecision[] }>(
    `/api/decisions${qs ? `?${qs}` : ""}`
  );
  return res.decisions;
}

export async function createDecision(input: {
  meetingId: string;
  text: string;
  context?: string | null;
  status?: TrackedDecisionStatus;
}): Promise<TrackedDecision> {
  const res = await fetchJson<{ decision: TrackedDecision }>("/api/decisions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.decision;
}

export async function updateDecision(
  decisionId: string,
  patch: Partial<{
    text: string;
    context: string | null;
    status: TrackedDecisionStatus;
    note: string;
  }>
): Promise<TrackedDecision> {
  const res = await fetchJson<{ decision: TrackedDecision }>(
    `/api/decisions/${encodeURIComponent(decisionId)}`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return res.decision;
}

export async function getMeetingChat(meetingId: string): Promise<MeetingChatMessage[]> {
  const res = await fetchJson<{ messages: MeetingChatMessage[] }>(
    `/api/meetings/${encodeURIComponent(meetingId)}/chat`
  );
  return res.messages;
}

export async function askMeetingQuestion(
  meetingId: string,
  question: string
): Promise<{ userMessage: MeetingChatMessage; assistantMessage: MeetingChatMessage }> {
  return fetchJson(`/api/meetings/${encodeURIComponent(meetingId)}/ask`, {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}

export async function getMeetingTranslations(
  meetingId: string,
  targetLanguage?: string
): Promise<MeetingTranslation[]> {
  const qs = targetLanguage ? `?targetLanguage=${encodeURIComponent(targetLanguage)}` : "";
  const res = await fetchJson<{ translations: MeetingTranslation[] }>(
    `/api/meetings/${encodeURIComponent(meetingId)}/translations${qs}`
  );
  return res.translations;
}

export async function translateMeeting(
  meetingId: string,
  targetLanguage: string
): Promise<MeetingTranslation[]> {
  const res = await fetchJson<{ translations: MeetingTranslation[] }>(
    `/api/meetings/${encodeURIComponent(meetingId)}/translate`,
    { method: "POST", body: JSON.stringify({ targetLanguage }) }
  );
  return res.translations;
}

export async function listFollowUpEmails(meetingId: string): Promise<FollowUpEmail[]> {
  const res = await fetchJson<{ emails: FollowUpEmail[] }>(
    `/api/meetings/${encodeURIComponent(meetingId)}/emails`
  );
  return res.emails;
}

export async function generateFollowUpEmail(
  meetingId: string,
  tone: EmailTone
): Promise<FollowUpEmail> {
  const res = await fetchJson<{ email: FollowUpEmail }>(
    `/api/meetings/${encodeURIComponent(meetingId)}/email`,
    { method: "POST", body: JSON.stringify({ tone }) }
  );
  return res.email;
}

export async function updateFollowUpEmail(
  emailId: string,
  patch: { subject?: string; body?: string }
): Promise<FollowUpEmail> {
  const res = await fetchJson<{ email: FollowUpEmail }>(
    `/api/emails/${encodeURIComponent(emailId)}`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return res.email;
}

export async function queryMeetingMemory(question: string): Promise<MemoryQueryResult> {
  return fetchJson<MemoryQueryResult>("/api/memory/query", {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}

export async function listBriefs(): Promise<MeetingBrief[]> {
  const res = await fetchJson<{ briefs: MeetingBrief[] }>("/api/briefs");
  return res.briefs;
}

export async function generateBrief(input: {
  topic: string;
  meetingId?: string;
}): Promise<MeetingBrief> {
  const res = await fetchJson<{ brief: MeetingBrief }>("/api/briefs", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return res.brief;
}

// --- Auth & Quick Mode ---
export async function createAnonymousSession(): Promise<{
  session: AnonymousSessionInfo;
  sessionToken: string;
}> {
  return fetchJson("/api/auth/anonymous", { method: "POST" });
}

export async function registerAccount(input: {
  email: string;
  password: string;
  fullName?: string;
  anonymousSessionId?: string;
}): Promise<{ user: UserProfile; token: string; claimedMeetings: number }> {
  return fetchJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function loginAccount(input: {
  email: string;
  password: string;
  anonymousSessionId?: string;
}): Promise<{ user: UserProfile; token: string; claimedMeetings: number }> {
  return fetchJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getUserPreferences(): Promise<{
  preferences: {
    default_language: string;
    translation_enabled: boolean;
    translation_target_language: string | null;
    theme: "light" | "dark" | "system";
    retention_days: number;
  } | null;
}> {
  return fetchJson("/api/auth/preferences");
}

export async function updateUserPreferences(patch: {
  defaultLanguage?: string;
  translationEnabled?: boolean;
  translationTargetLanguage?: string | null;
  theme?: "light" | "dark" | "system";
  retentionDays?: number;
}): Promise<{ preferences: unknown }> {
  return fetchJson("/api/auth/preferences", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export function getExportUrl(path: string): string {
  return `${getApiBaseUrl()}${path}`;
}
