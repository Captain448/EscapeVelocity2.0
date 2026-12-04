import type { MeetingStatus } from "../../../shared/contracts/meeting";
import type { MeetingNotes } from "../../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import { DatabaseError, NotFoundError } from "../errors";
import { getSupabaseClient } from "./supabaseClient";
import type {
  CreateMeetingExtendedInput,
  ListMeetingsFilter,
  MeetingRecord,
  MeetingRow,
  MeetingTranscriptResult,
  SpeakerRow,
  TranscriptSegmentRow,
} from "./types";
import {
  defaultSpeakerDisplayName,
  validateCreateMeetingInput,
  validateFinalTranscriptSegment,
  validateMeetingStatus,
  validateSpeaker,
  validateUuid,
} from "./validation";

function mapMeetingRow(row: MeetingRow): MeetingRecord {
  return {
    meetingId: row.id,
    title: row.title,
    status: row.status,
    platform: row.platform ?? "browser_tab",
    sourceMode: row.source_mode ?? "tab",
    language: row.language ?? "en",
    translationTargetLanguage: row.translation_target_language ?? null,
    userId: row.user_id ?? null,
    workspaceId: row.workspace_id ?? null,
    anonymousSessionId: row.anonymous_session_id ?? null,
    createdAt: row.created_at,
    endedAt: row.ended_at,
    durationSeconds:
      row.duration_seconds === null || row.duration_seconds === undefined
        ? null
        : Number(row.duration_seconds),
    shareToken: row.share_token,
    shareRevokedAt: row.share_revoked_at,
    notes: row.notes_json ?? null,
    deletedAt: row.deleted_at ?? null,
  };
}

function mapSegmentRow(row: TranscriptSegmentRow): TranscriptSegment {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    speakerId: row.speaker_id === null || row.speaker_id === undefined ? null : Number(row.speaker_id),
    text: row.text,
    startTime: Number(row.start_time),
    endTime: Number(row.end_time),
    isFinal: true,
  };
}

function mapSpeakerRow(row: SpeakerRow): Speaker {
  return {
    speakerId: Number(row.speaker_id),
    displayName: row.display_name,
  };
}

function handleSupabaseError(operation: string, error: { code?: string; message: string }, context?: string): never {
  const suffix = context ? ` (${context})` : "";
  console.error(`[database] ${operation} failed${suffix}: ${error.code ?? "UNKNOWN"} - ${error.message}`);

  if (error.code === "23503") {
    throw new NotFoundError(`Referenced meeting does not exist during ${operation}.`);
  }

  throw new DatabaseError(`Database error during ${operation}: ${error.message}`, {
    code: error.code,
  });
}

const TERMINAL_OR_POST_RECORDING_STATUSES = new Set<MeetingStatus>([
  "finalizing",
  "transcript_ready",
  "generating_notes",
  "completed",
  "summary_failed",
  "error",
]);

export async function createMeeting(
  input: CreateMeetingExtendedInput = {}
): Promise<{ meetingId: string; title: string }> {
  const validated = validateCreateMeetingInput(input);
  const supabase = getSupabaseClient();

  const insertPayload: Record<string, unknown> = {
    title: validated.title,
    status: "created",
    platform: validated.platform,
    source_mode: validated.sourceMode,
    language: validated.language,
    translation_target_language: validated.translationTargetLanguage,
    user_id: validated.userId,
    workspace_id: validated.workspaceId,
    anonymous_session_id: validated.anonymousSessionId,
  };

  const { data, error } = await supabase
    .from("meetings")
    .insert(insertPayload)
    .select("id, title")
    .single();

  if (error || !data) {
    handleSupabaseError("createMeeting", error ?? { message: "No row returned" });
  }

  return {
    meetingId: data.id as string,
    title: data.title as string,
  };
}

export async function getMeetingById(meetingId: string): Promise<MeetingRecord | null> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .eq("id", validMeetingId)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    handleSupabaseError("getMeetingById", error, `meetingId=${validMeetingId}`);
  }

  if (!data) {
    return null;
  }

  return mapMeetingRow(data as MeetingRow);
}

export async function listMeetings(filter: ListMeetingsFilter = {}): Promise<MeetingRecord[]> {
  const supabase = getSupabaseClient();
  let query = supabase
    .from("meetings")
    .select("*")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });

  if (filter.userId) {
    query = query.eq("user_id", filter.userId);
  } else if (filter.anonymousSessionId) {
    query = query.eq("anonymous_session_id", filter.anonymousSessionId);
  }

  if (filter.platform) {
    query = query.eq("platform", filter.platform);
  }
  if (filter.dateFrom) {
    query = query.gte("created_at", filter.dateFrom);
  }
  if (filter.dateTo) {
    query = query.lte("created_at", filter.dateTo);
  }
  if (filter.limit && filter.limit > 0) {
    query = query.limit(filter.limit);
  }

  const { data, error } = await query;
  if (error) {
    handleSupabaseError("listMeetings", error);
  }

  let rows = ((data ?? []) as MeetingRow[]).map(mapMeetingRow);
  if (filter.search && filter.search.trim().length > 0) {
    const q = filter.search.trim().toLowerCase();
    rows = rows.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.notes?.summary ?? "").toLowerCase().includes(q) ||
        m.platform.toLowerCase().includes(q)
    );
  }

  return rows;
}

export async function updateMeetingMetadata(
  meetingId: string,
  patch: Partial<{
    title: string;
    platform: MeetingRecord["platform"];
    sourceMode: MeetingRecord["sourceMode"];
    language: string;
    translationTargetLanguage: string | null;
    userId: string | null;
    workspaceId: string | null;
    anonymousSessionId: string | null;
  }>
): Promise<MeetingRecord> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const existing = await getMeetingById(validMeetingId);
  if (!existing) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const updatePayload: Record<string, unknown> = {};
  if (patch.title !== undefined) updatePayload.title = patch.title.trim() || "Untitled meeting";
  if (patch.platform !== undefined) updatePayload.platform = patch.platform;
  if (patch.sourceMode !== undefined) updatePayload.source_mode = patch.sourceMode;
  if (patch.language !== undefined) updatePayload.language = patch.language;
  if (patch.translationTargetLanguage !== undefined) {
    updatePayload.translation_target_language = patch.translationTargetLanguage;
  }
  if (patch.userId !== undefined) updatePayload.user_id = patch.userId;
  if (patch.workspaceId !== undefined) updatePayload.workspace_id = patch.workspaceId;
  if (patch.anonymousSessionId !== undefined) {
    updatePayload.anonymous_session_id = patch.anonymousSessionId;
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase.from("meetings").update(updatePayload).eq("id", validMeetingId);
  if (error) {
    handleSupabaseError("updateMeetingMetadata", error, `meetingId=${validMeetingId}`);
  }

  const updated = await getMeetingById(validMeetingId);
  if (!updated) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found after update.`);
  }
  return updated;
}

export async function deleteMeeting(meetingId: string): Promise<void> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const existing = await getMeetingById(validMeetingId);
  if (!existing) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("meetings")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", validMeetingId);

  if (error) {
    handleSupabaseError("deleteMeeting", error, `meetingId=${validMeetingId}`);
  }
}

async function computeDurationSeconds(meeting: MeetingRecord, endedAtIso: string): Promise<number> {
  const supabase = getSupabaseClient();
  const { data: latestSegment, error } = await supabase
    .from("transcript_segments")
    .select("end_time")
    .eq("meeting_id", meeting.meetingId)
    .order("end_time", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!error && latestSegment && latestSegment.end_time !== null && latestSegment.end_time !== undefined) {
    const maxEnd = Number(latestSegment.end_time);
    if (Number.isFinite(maxEnd) && maxEnd >= 0) {
      return maxEnd;
    }
  }

  const startedMs = Date.parse(meeting.createdAt);
  const endedMs = Date.parse(endedAtIso);
  if (Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs >= startedMs) {
    return Math.round(((endedMs - startedMs) / 1000) * 100) / 100;
  }

  return 0;
}

export async function setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const validStatus = validateMeetingStatus(status);
  const existing = await getMeetingById(validMeetingId);

  if (!existing) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const updatePayload: Record<string, unknown> = {
    status: validStatus,
  };

  if (TERMINAL_OR_POST_RECORDING_STATUSES.has(validStatus) && !existing.endedAt) {
    updatePayload.ended_at = new Date().toISOString();
  }

  if (
    (validStatus === "transcript_ready" || validStatus === "completed" || validStatus === "summary_failed") &&
    existing.durationSeconds === null
  ) {
    const endedAtIso = (updatePayload.ended_at as string | undefined) ?? existing.endedAt ?? new Date().toISOString();
    updatePayload.duration_seconds = await computeDurationSeconds(existing, endedAtIso);
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase.from("meetings").update(updatePayload).eq("id", validMeetingId);

  if (error) {
    handleSupabaseError("setMeetingStatus", error, `meetingId=${validMeetingId}`);
  }
}

async function ensureDefaultSpeaker(meetingId: string, speakerId: number): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from("speakers").upsert(
    {
      meeting_id: meetingId,
      speaker_id: speakerId,
      display_name: defaultSpeakerDisplayName(speakerId),
    },
    {
      onConflict: "meeting_id,speaker_id",
      ignoreDuplicates: true,
    }
  );

  if (error) {
    handleSupabaseError("ensureDefaultSpeaker", error, `meetingId=${meetingId}`);
  }
}

/**
 * Idempotently persists a finalized transcript segment.
 * Interim segments (isFinal !== true) are rejected and never stored.
 */
export async function saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void> {
  const validSegment = validateFinalTranscriptSegment(segment);
  const supabase = getSupabaseClient();

  const { error } = await supabase.from("transcript_segments").upsert(
    {
      id: validSegment.id,
      meeting_id: validSegment.meetingId,
      speaker_id: validSegment.speakerId,
      text: validSegment.text,
      start_time: validSegment.startTime,
      end_time: validSegment.endTime,
    },
    {
      onConflict: "id",
      ignoreDuplicates: true,
    }
  );

  if (error) {
    handleSupabaseError("saveFinalTranscriptSegment", error, `meetingId=${validSegment.meetingId}`);
  }

  if (validSegment.speakerId !== null) {
    await ensureDefaultSpeaker(validSegment.meetingId, validSegment.speakerId);
  }
}

export async function saveSpeaker(meetingId: string, speaker: Speaker): Promise<void> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const validSpeaker = validateSpeaker(speaker);
  const supabase = getSupabaseClient();

  const { error } = await supabase.from("speakers").upsert(
    {
      meeting_id: validMeetingId,
      speaker_id: validSpeaker.speakerId,
      display_name: validSpeaker.displayName,
    },
    {
      onConflict: "meeting_id,speaker_id",
    }
  );

  if (error) {
    handleSupabaseError("saveSpeaker", error, `meetingId=${validMeetingId}`);
  }
}

export async function getFinalTranscript(meetingId: string): Promise<MeetingTranscriptResult> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);

  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const supabase = getSupabaseClient();

  const [segmentsResponse, speakersResponse] = await Promise.all([
    supabase
      .from("transcript_segments")
      .select("id, meeting_id, speaker_id, text, start_time, end_time, created_at")
      .eq("meeting_id", validMeetingId)
      .order("start_time", { ascending: true })
      .order("end_time", { ascending: true })
      .order("id", { ascending: true }),
    supabase
      .from("speakers")
      .select("id, meeting_id, speaker_id, display_name")
      .eq("meeting_id", validMeetingId)
      .order("speaker_id", { ascending: true }),
  ]);

  if (segmentsResponse.error) {
    handleSupabaseError("getFinalTranscript.segments", segmentsResponse.error, `meetingId=${validMeetingId}`);
  }

  if (speakersResponse.error) {
    handleSupabaseError("getFinalTranscript.speakers", speakersResponse.error, `meetingId=${validMeetingId}`);
  }

  const segments = ((segmentsResponse.data ?? []) as TranscriptSegmentRow[])
    .map(mapSegmentRow)
    .sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime || a.id.localeCompare(b.id));

  const speakers = ((speakersResponse.data ?? []) as SpeakerRow[])
    .map(mapSpeakerRow)
    .sort((a, b) => a.speakerId - b.speakerId);

  return { segments, speakers };
}

export async function saveMeetingNotesAndShareToken(
  meetingId: string,
  notes: MeetingNotes,
  candidateShareToken: string
): Promise<{ shareToken: string }> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const existing = await getMeetingById(validMeetingId);

  if (!existing) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const activeToken =
    existing.shareToken && !existing.shareRevokedAt ? existing.shareToken : candidateShareToken;
  const endedAt = existing.endedAt ?? new Date().toISOString();
  const durationSeconds =
    existing.durationSeconds !== null
      ? existing.durationSeconds
      : await computeDurationSeconds(existing, endedAt);

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("meetings")
    .update({
      notes_json: notes,
      share_token: activeToken,
      share_revoked_at: null,
      status: "completed",
      ended_at: endedAt,
      duration_seconds: durationSeconds,
    })
    .eq("id", validMeetingId);

  if (error) {
    handleSupabaseError("saveMeetingNotesAndShareToken", error, `meetingId=${validMeetingId}`);
  }

  return { shareToken: activeToken };
}

export async function getMeetingByShareToken(token: string): Promise<MeetingRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meetings")
    .select("*")
    .eq("share_token", token)
    .is("share_revoked_at", null)
    .is("deleted_at", null)
    .maybeSingle();

  if (error) {
    handleSupabaseError("getMeetingByShareToken", error);
  }

  if (!data) {
    return null;
  }

  return mapMeetingRow(data as MeetingRow);
}

export async function revokeShareToken(meetingId: string): Promise<void> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const existing = await getMeetingById(validMeetingId);

  if (!existing) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("meetings")
    .update({
      share_revoked_at: new Date().toISOString(),
    })
    .eq("id", validMeetingId);

  if (error) {
    handleSupabaseError("revokeShareToken", error, `meetingId=${validMeetingId}`);
  }
}
