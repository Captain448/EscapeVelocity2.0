import { createHash, randomUUID } from "node:crypto";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import type { MeetingTask, TaskStatus } from "../../../shared/contracts/voxora";
import { getMeetingById, getSupabaseClient, validateUuid } from "../database";
import { DatabaseError, NotFoundError, ValidationError } from "../errors";

interface MeetingTaskRow {
  id: string;
  meeting_id: string;
  user_id: string | null;
  anonymous_session_id: string | null;
  title: string;
  assignee: string | null;
  deadline: string | null;
  due_date: string | null;
  status: TaskStatus;
  is_confirmed: boolean;
  confidence: number | string | null;
  source_segment_id: string | null;
  timestamp_seconds: number | string | null;
  dedup_key: string | null;
  created_at: string;
  updated_at: string;
}

function mapTaskRow(row: MeetingTaskRow): MeetingTask {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    title: row.title,
    assignee: row.assignee ?? null,
    deadline: row.deadline ?? null,
    dueDate: row.due_date ?? null,
    status: row.status,
    isConfirmed: Boolean(row.is_confirmed),
    confidence:
      row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
    sourceSegmentId: row.source_segment_id ?? null,
    timestampSeconds:
      row.timestamp_seconds === null || row.timestamp_seconds === undefined
        ? null
        : Number(row.timestamp_seconds),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildDedupKey(meetingId: string, title: string): string {
  const normalized = title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return createHash("sha256").update(`${meetingId}:${normalized}`).digest("hex").slice(0, 32);
}

const ACTION_COMMITMENT_REGEX =
  /\b([A-Z][a-z]+|I|we|someone|team)\s+(?:will|need to|needs to|should|must|agreed to|going to)\s+([^.?!]{6,140})/i;

const DEADLINE_REGEX =
  /\b(by\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|today|end of day|eod|next week|\d{4}-\d{2}-\d{2})|tomorrow|next week)\b/i;

/**
 * Extracts potential live action items incrementally from a finalized transcript segment.
 * Marks items as isConfirmed=false so users can confirm, edit, or dismiss them.
 */
export async function detectPotentialTasksFromSegment(
  segment: TranscriptSegment,
  speakers: Speaker[] = [],
): Promise<MeetingTask[]> {
  if (!segment.isFinal) return [];

  const match = segment.text.match(ACTION_COMMITMENT_REGEX);
  if (!match) return [];

  const rawActor = match[1].trim();
  const rawAction = match[2].trim();
  const title = rawAction.charAt(0).toUpperCase() + rawAction.slice(1);
  const deadlineMatch = segment.text.match(DEADLINE_REGEX);
  const deadline = deadlineMatch ? deadlineMatch[1].trim() : null;

  let assignee: string | null = null;
  if (!/^(i|we|someone|team)$/i.test(rawActor)) {
    assignee = rawActor;
  } else if (/^i$/i.test(rawActor) && segment.speakerId !== null) {
    const found = speakers.find((s) => s.speakerId === segment.speakerId);
    assignee = found?.displayName ?? `Speaker ${segment.speakerId + 1}`;
  }

  const meeting = await getMeetingById(segment.meetingId);
  if (!meeting) return [];

  const dedupKey = buildDedupKey(segment.meetingId, title);
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("meeting_tasks")
    .upsert(
      {
        id: randomUUID(),
        meeting_id: segment.meetingId,
        user_id: meeting.userId,
        anonymous_session_id: meeting.anonymousSessionId,
        title,
        assignee,
        deadline,
        status: "pending",
        is_confirmed: false,
        confidence: 0.72,
        source_segment_id: segment.id,
        timestamp_seconds: segment.startTime,
        dedup_key: dedupKey,
        updated_at: now,
      },
      { onConflict: "meeting_id,dedup_key", ignoreDuplicates: true },
    )
    .select("*")
    .maybeSingle();

  if (error) {
    throw new DatabaseError(`Failed to persist detected task: ${error.message}`);
  }

  return data ? [mapTaskRow(data as MeetingTaskRow)] : [];
}

/**
 * Syncs Gemini-extracted action items into meeting_tasks idempotently as confirmed tasks.
 */
export async function syncNotesActionItemsToTasks(
  meetingId: string,
  notes: MeetingNotes,
): Promise<MeetingTask[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  if (notes.actionItems.length === 0) {
    return listTasks({ meetingId: validMeetingId });
  }

  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  for (const item of notes.actionItems) {
    const dedupKey = buildDedupKey(validMeetingId, item.task);
    const { error } = await supabase.from("meeting_tasks").upsert(
      {
        id: randomUUID(),
        meeting_id: validMeetingId,
        user_id: meeting.userId,
        anonymous_session_id: meeting.anonymousSessionId,
        title: item.task,
        assignee: item.assignee,
        deadline: item.deadline,
        status: "pending",
        is_confirmed: true,
        confidence: 0.9,
        timestamp_seconds: item.timestamp,
        dedup_key: dedupKey,
        updated_at: now,
      },
      { onConflict: "meeting_id,dedup_key", ignoreDuplicates: true },
    );

    if (error) {
      throw new DatabaseError(`Failed to sync meeting task: ${error.message}`);
    }
  }

  return listTasks({ meetingId: validMeetingId });
}

export async function listTasks(filter: {
  meetingId?: string;
  userId?: string | null;
  anonymousSessionId?: string | null;
  status?: TaskStatus;
} = {}): Promise<MeetingTask[]> {
  const supabase = getSupabaseClient();
  let query = supabase
    .from("meeting_tasks")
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
    throw new DatabaseError(`Failed to list tasks: ${error.message}`);
  }
  return ((data ?? []) as MeetingTaskRow[]).map(mapTaskRow);
}

export async function createTask(input: {
  meetingId: string;
  title: string;
  assignee?: string | null;
  deadline?: string | null;
  dueDate?: string | null;
  isConfirmed?: boolean;
  timestampSeconds?: number | null;
}): Promise<MeetingTask> {
  const validMeetingId = validateUuid(input.meetingId, "meetingId");
  const trimmedTitle = input.title?.trim();
  if (!trimmedTitle) {
    throw new ValidationError("Task title cannot be empty.");
  }

  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const dedupKey = buildDedupKey(validMeetingId, trimmedTitle);
  const supabase = getSupabaseClient();
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("meeting_tasks")
    .upsert(
      {
        id: randomUUID(),
        meeting_id: validMeetingId,
        user_id: meeting.userId,
        anonymous_session_id: meeting.anonymousSessionId,
        title: trimmedTitle,
        assignee: input.assignee?.trim() || null,
        deadline: input.deadline?.trim() || null,
        due_date: input.dueDate ?? null,
        status: "pending",
        is_confirmed: input.isConfirmed ?? true,
        confidence: 1,
        timestamp_seconds: input.timestampSeconds ?? null,
        dedup_key: dedupKey,
        updated_at: now,
      },
      { onConflict: "meeting_id,dedup_key" },
    )
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to create task: ${error?.message ?? "No row returned"}`);
  }

  return mapTaskRow(data as MeetingTaskRow);
}

export async function updateTask(
  taskId: string,
  patch: Partial<{
    title: string;
    assignee: string | null;
    deadline: string | null;
    dueDate: string | null;
    status: TaskStatus;
    isConfirmed: boolean;
  }>,
): Promise<MeetingTask> {
  const validTaskId = validateUuid(taskId, "taskId");
  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (patch.title !== undefined) {
    const trimmed = patch.title.trim();
    if (!trimmed) throw new ValidationError("Task title cannot be empty.");
    updatePayload.title = trimmed;
  }
  if (patch.assignee !== undefined) updatePayload.assignee = patch.assignee?.trim() || null;
  if (patch.deadline !== undefined) updatePayload.deadline = patch.deadline?.trim() || null;
  if (patch.dueDate !== undefined) updatePayload.due_date = patch.dueDate;
  if (patch.status !== undefined) updatePayload.status = patch.status;
  if (patch.isConfirmed !== undefined) updatePayload.is_confirmed = patch.isConfirmed;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_tasks")
    .update(updatePayload)
    .eq("id", validTaskId)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new DatabaseError(`Failed to update task: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError(`Task ${validTaskId} not found.`);
  }
  return mapTaskRow(data as MeetingTaskRow);
}
