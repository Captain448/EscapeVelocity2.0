import { randomUUID } from "node:crypto";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type {
  DecisionHistoryEntry,
  TrackedDecision,
  TrackedDecisionStatus,
} from "../../../shared/contracts/voxora";
import { getMeetingById, getSupabaseClient, validateUuid } from "../database";
import { DatabaseError, NotFoundError, ValidationError } from "../errors";

interface MeetingDecisionRow {
  id: string;
  meeting_id: string;
  user_id: string | null;
  anonymous_session_id: string | null;
  text: string;
  context: string | null;
  status: TrackedDecisionStatus;
  timestamp_seconds: number | string | null;
  history_json: DecisionHistoryEntry[];
  created_at: string;
  updated_at: string;
}

const VALID_DECISION_STATUSES = new Set<TrackedDecisionStatus>([
  "proposed",
  "confirmed",
  "conditional",
  "pending",
  "rejected",
]);

function mapDecisionRow(row: MeetingDecisionRow): TrackedDecision {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    text: row.text,
    context: row.context ?? null,
    status: row.status,
    timestampSeconds:
      row.timestamp_seconds === null || row.timestamp_seconds === undefined
        ? null
        : Number(row.timestamp_seconds),
    history: Array.isArray(row.history_json) ? row.history_json : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapNotesStatusToTrackedStatus(
  status: MeetingNotes["decisions"][number]["status"],
): TrackedDecisionStatus {
  if (status === "unclear") return "pending";
  return status;
}

export async function syncNotesDecisions(
  meetingId: string,
  notes: MeetingNotes,
): Promise<TrackedDecision[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const existing = await listDecisions({ meetingId: validMeetingId });
  const existingTexts = new Set(existing.map((d) => d.text.trim().toLowerCase()));
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  for (const decision of notes.decisions) {
    if (existingTexts.has(decision.text.trim().toLowerCase())) {
      continue;
    }
    const status = mapNotesStatusToTrackedStatus(decision.status);
    const { error } = await supabase.from("meeting_decisions").insert({
      id: randomUUID(),
      meeting_id: validMeetingId,
      user_id: meeting.userId,
      anonymous_session_id: meeting.anonymousSessionId,
      text: decision.text,
      context: null,
      status,
      timestamp_seconds: decision.timestamp,
      history_json: [{ status, changedAt: now, note: "Extracted from AI meeting notes" }],
    });
    if (error) {
      throw new DatabaseError(`Failed to sync decision: ${error.message}`);
    }
  }

  return listDecisions({ meetingId: validMeetingId });
}

export async function listDecisions(filter: {
  meetingId?: string;
  userId?: string | null;
  anonymousSessionId?: string | null;
  status?: TrackedDecisionStatus;
} = {}): Promise<TrackedDecision[]> {
  const supabase = getSupabaseClient();
  let query = supabase
    .from("meeting_decisions")
    .select("*")
    .order("created_at", { ascending: true });

  if (filter.meetingId) {
    query = query.eq("meeting_id", validateUuid(filter.meetingId, "meetingId"));
  }
  if (filter.userId) {
    query = query.eq("user_id", filter.userId);
  } else if (filter.anonymousSessionId) {
    query = query.eq("anonymous_session_id", filter.anonymousSessionId);
  }
  if (filter.status) {
    query = query.eq("status", filter.status);
  }

  const { data, error } = await query;
  if (error) {
    throw new DatabaseError(`Failed to list decisions: ${error.message}`);
  }
  return ((data ?? []) as MeetingDecisionRow[]).map(mapDecisionRow);
}

export async function createDecision(input: {
  meetingId: string;
  text: string;
  context?: string | null;
  status?: TrackedDecisionStatus;
  timestampSeconds?: number | null;
}): Promise<TrackedDecision> {
  const validMeetingId = validateUuid(input.meetingId, "meetingId");
  const text = input.text?.trim();
  if (!text) throw new ValidationError("Decision text cannot be empty.");

  const status = input.status ?? "proposed";
  if (!VALID_DECISION_STATUSES.has(status)) {
    throw new ValidationError("Invalid decision status.");
  }

  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) throw new NotFoundError(`Meeting ${validMeetingId} not found.`);

  const now = new Date().toISOString();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_decisions")
    .insert({
      id: randomUUID(),
      meeting_id: validMeetingId,
      user_id: meeting.userId,
      anonymous_session_id: meeting.anonymousSessionId,
      text,
      context: input.context?.trim() || null,
      status,
      timestamp_seconds: input.timestampSeconds ?? null,
      history_json: [{ status, changedAt: now, note: "Created manually" }],
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to create decision: ${error?.message ?? "No row"}`);
  }
  return mapDecisionRow(data as MeetingDecisionRow);
}

export async function updateDecision(
  decisionId: string,
  patch: Partial<{
    text: string;
    context: string | null;
    status: TrackedDecisionStatus;
    note: string;
  }>,
): Promise<TrackedDecision> {
  const validId = validateUuid(decisionId, "decisionId");
  const supabase = getSupabaseClient();

  const { data: existingData, error: fetchErr } = await supabase
    .from("meeting_decisions")
    .select("*")
    .eq("id", validId)
    .maybeSingle();

  if (fetchErr) throw new DatabaseError(`Failed to load decision: ${fetchErr.message}`);
  if (!existingData) throw new NotFoundError(`Decision ${validId} not found.`);

  const existing = existingData as MeetingDecisionRow;
  const history: DecisionHistoryEntry[] = Array.isArray(existing.history_json)
    ? [...existing.history_json]
    : [];

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (patch.text !== undefined) {
    const trimmed = patch.text.trim();
    if (!trimmed) throw new ValidationError("Decision text cannot be empty.");
    updatePayload.text = trimmed;
  }
  if (patch.context !== undefined) updatePayload.context = patch.context?.trim() || null;

  if (patch.status !== undefined) {
    if (!VALID_DECISION_STATUSES.has(patch.status)) {
      throw new ValidationError("Invalid decision status.");
    }
    updatePayload.status = patch.status;
    history.push({
      status: patch.status,
      changedAt: new Date().toISOString(),
      ...(patch.note ? { note: patch.note } : {}),
    });
    updatePayload.history_json = history;
  }

  const { data, error } = await supabase
    .from("meeting_decisions")
    .update(updatePayload)
    .eq("id", validId)
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to update decision: ${error?.message ?? "No row"}`);
  }

  return mapDecisionRow(data as MeetingDecisionRow);
}
