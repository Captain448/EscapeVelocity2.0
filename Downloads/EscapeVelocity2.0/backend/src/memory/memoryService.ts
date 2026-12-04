import { randomUUID } from "node:crypto";
import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import type { MeetingPlatform } from "../../../shared/contracts/meeting";
import type {
  MeetingBrief,
  MeetingTask,
  MemoryQueryResult,
  MemorySourceReference,
} from "../../../shared/contracts/voxora";
import { getGeminiGenerator } from "../ai/geminiClient";
import {
  defaultSpeakerDisplayName,
  getFinalTranscript,
  getMeetingById,
  getSupabaseClient,
  listMeetings,
  validateUuid,
} from "../database";
import { AiGenerationError, DatabaseError, NotFoundError, ValidationError } from "../errors";
import { listDecisions, listTasks } from "../tasks";

interface EmbeddingRow {
  id: string;
  meeting_id: string;
  user_id: string | null;
  workspace_id: string | null;
  anonymous_session_id: string | null;
  segment_id: string | null;
  content: string;
  speaker_label: string | null;
  start_time: number | string | null;
  embedding_json: Record<string, number> | null;
  keywords: string[];
  created_at: string;
}

interface BriefRow {
  id: string;
  meeting_id: string | null;
  user_id: string | null;
  workspace_id: string | null;
  anonymous_session_id: string | null;
  topic: string;
  summary: string;
  previous_decisions_json: MeetingBrief["previousDecisions"];
  unresolved_tasks_json: MeetingBrief["unresolvedTasks"];
  open_questions_json: string[];
  suggested_topics_json: string[];
  source_meeting_ids: string[];
  created_at: string;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "have",
  "from",
  "will",
  "what",
  "when",
  "where",
  "which",
  "about",
  "there",
  "their",
  "they",
  "were",
  "been",
  "into",
  "your",
  "just",
  "like",
  "also",
  "some",
]);

function extractKeywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return [...new Set(words)];
}

function buildTermVector(text: string): Record<string, number> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const counts: Record<string, number> = {};
  for (const t of tokens) counts[t] = (counts[t] ?? 0) + 1;
  const norm = Math.sqrt(Object.values(counts).reduce((acc, v) => acc + v * v, 0)) || 1;
  for (const k of Object.keys(counts)) counts[k] = counts[k] / norm;
  return counts;
}

function cosineSimilarity(a: Record<string, number>, b: Record<string, number>): number {
  let score = 0;
  for (const [k, v] of Object.entries(a)) {
    if (b[k]) score += v * b[k];
  }
  return score;
}

/**
 * Indexes finalized transcript segments for cross-meeting semantic retrieval,
 * strictly tagged with meeting owner (user_id / workspace_id / anonymous_session_id).
 */
export async function indexMeetingForMemory(meetingId: string): Promise<number> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const { segments, speakers } = await getFinalTranscript(validMeetingId);
  const speakerMap = new Map<number, string>();
  for (const s of speakers) speakerMap.set(s.speakerId, s.displayName);

  const supabase = getSupabaseClient();
  // Remove stale embeddings for this meeting before re-indexing
  await supabase.from("meeting_embeddings").delete().eq("meeting_id", validMeetingId);

  if (segments.length === 0) return 0;

  const rows = segments.map((seg) => {
    const speakerLabel =
      seg.speakerId === null
        ? "Unknown speaker"
        : speakerMap.get(seg.speakerId) ?? defaultSpeakerDisplayName(seg.speakerId);
    return {
      id: randomUUID(),
      meeting_id: validMeetingId,
      user_id: meeting.userId,
      workspace_id: meeting.workspaceId,
      anonymous_session_id: meeting.anonymousSessionId,
      segment_id: seg.id,
      content: seg.text,
      speaker_label: speakerLabel,
      start_time: seg.startTime,
      embedding_json: buildTermVector(`${meeting.title} ${seg.text}`),
      keywords: extractKeywords(seg.text),
    };
  });

  const { error } = await supabase.from("meeting_embeddings").insert(rows);
  if (error) {
    throw new DatabaseError(`Failed to index meeting memory: ${error.message}`);
  }
  return rows.length;
}

const memoryAnswerSchema = z.object({
  answer: z.string().trim().min(1),
  recurringTopics: z.array(z.string()).default([]),
});

const MEMORY_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    recurringTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["answer", "recurringTopics"],
};

export async function queryMeetingMemory(params: {
  question: string;
  userId?: string | null;
  anonymousSessionId?: string | null;
}): Promise<MemoryQueryResult> {
  const question = params.question?.trim();
  if (!question) {
    throw new ValidationError("Memory question cannot be empty.");
  }

  const ownedMeetings = await listMeetings({
    userId: params.userId,
    anonymousSessionId: params.anonymousSessionId,
  });

  if (ownedMeetings.length === 0) {
    return {
      answer: "No meetings were found in your meeting memory yet.",
      sources: [],
      recurringTopics: [],
      unresolvedTasks: [],
    };
  }

  const meetingMap = new Map(ownedMeetings.map((m) => [m.meetingId, m]));
  const ownedIds = ownedMeetings.map((m) => m.meetingId);

  const supabase = getSupabaseClient();
  const { data: embeddingRows, error: embErr } = await supabase
    .from("meeting_embeddings")
    .select("*")
    .in("meeting_id", ownedIds);

  if (embErr) {
    throw new DatabaseError(`Failed to query meeting embeddings: ${embErr.message}`);
  }

  const queryVec = buildTermVector(question);
  const queryKeywords = extractKeywords(question);

  const scored = ((embeddingRows ?? []) as EmbeddingRow[]).map((row) => {
    const vecScore = row.embedding_json ? cosineSimilarity(queryVec, row.embedding_json) : 0;
    const kwMatches = queryKeywords.filter((k) => row.keywords?.includes(k)).length;
    return { row, score: vecScore + kwMatches * 0.25 };
  });

  scored.sort((a, b) => b.score - a.score);
  const topHits = scored.slice(0, 18).map((s) => s.row);

  const unresolvedTasks = (
    await listTasks({
      userId: params.userId,
      anonymousSessionId: params.anonymousSessionId,
    })
  ).filter((t) => t.status === "pending" || t.status === "in_progress");

  const sources: MemorySourceReference[] = topHits.map((hit) => {
    const mtg = meetingMap.get(hit.meeting_id);
    return {
      meetingId: hit.meeting_id,
      meetingTitle: mtg?.title ?? "Meeting",
      meetingDate: mtg?.createdAt ?? hit.created_at,
      platform: (mtg?.platform ?? "browser_tab") as MeetingPlatform,
      speakerLabel: hit.speaker_label ?? "Speaker",
      startTime:
        hit.start_time === null || hit.start_time === undefined ? null : Number(hit.start_time),
      excerpt: hit.content,
    };
  });

  const evidenceContext = sources.map(
    (s) =>
      `[Meeting="${s.meetingTitle}" | Date=${s.meetingDate} | ${s.speakerLabel} @ ${
        s.startTime ?? 0
      }s]: ${s.excerpt}`,
  );

  const generator = getGeminiGenerator();
  const raw = await generator.generateNotesJson({
    systemInstruction: [
      "You are VOXORA Meeting Memory AI. Answer cross-meeting questions ONLY from the provided historical evidence.",
      'Return ONLY JSON: { "answer": string, "recurringTopics": string[] }.',
      "Cite meeting titles and timestamps in your answer. If there is insufficient evidence, clearly state what is missing without inventing facts.",
    ].join("\n"),
    userPrompt: [
      `Question: ${question}`,
      `Matched historical excerpts:\n${evidenceContext.join("\n") || "None"}`,
      `Unresolved tasks (${unresolvedTasks.length}):\n${unresolvedTasks
        .slice(0, 10)
        .map((t) => `- ${t.title} (assignee=${t.assignee ?? "unassigned"}, deadline=${t.deadline ?? "none"})`)
        .join("\n")}`,
    ].join("\n\n"),
    responseSchema: MEMORY_GEMINI_SCHEMA,
  });

  let parsed: z.infer<typeof memoryAnswerSchema>;
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
    parsed = memoryAnswerSchema.parse(JSON.parse(cleaned));
  } catch (err) {
    throw new AiGenerationError(
      `Invalid Memory AI JSON response: ${err instanceof Error ? err.message : "Parse error"}`,
    );
  }

  return {
    answer: parsed.answer,
    sources,
    recurringTopics: parsed.recurringTopics,
    unresolvedTasks: unresolvedTasks.slice(0, 10),
  };
}

const briefOutputSchema = z.object({
  summary: z.string().trim().min(1),
  openQuestions: z.array(z.string()).default([]),
  suggestedTopics: z.array(z.string()).default([]),
});

const BRIEF_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    openQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
    suggestedTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ["summary", "openQuestions", "suggestedTopics"],
};

export async function generateMeetingBrief(params: {
  topic: string;
  meetingId?: string | null;
  userId?: string | null;
  anonymousSessionId?: string | null;
}): Promise<MeetingBrief> {
  const topic = params.topic?.trim();
  if (!topic) {
    throw new ValidationError("Meeting brief topic cannot be empty.");
  }

  const allMeetings = await listMeetings({
    userId: params.userId,
    anonymousSessionId: params.anonymousSessionId,
  });

  const keywords = extractKeywords(topic);
  const relatedMeetings = allMeetings
    .filter((m) => {
      if (keywords.length === 0) return true;
      const haystack = `${m.title} ${m.notes?.summary ?? ""}`.toLowerCase();
      return keywords.some((k) => haystack.includes(k));
    })
    .slice(0, 5);

  const selectedMeetings = relatedMeetings.length > 0 ? relatedMeetings : allMeetings.slice(0, 3);
  const selectedIds = new Set(selectedMeetings.map((m) => m.meetingId));

  const [allDecisions, allTasks] = await Promise.all([
    listDecisions({ userId: params.userId, anonymousSessionId: params.anonymousSessionId }),
    listTasks({ userId: params.userId, anonymousSessionId: params.anonymousSessionId }),
  ]);

  const previousDecisions = allDecisions
    .filter((d) => selectedIds.has(d.meetingId))
    .map((d) => ({
      meetingId: d.meetingId,
      meetingTitle: selectedMeetings.find((m) => m.meetingId === d.meetingId)?.title ?? "Meeting",
      text: d.text,
      status: d.status,
      timestampSeconds: d.timestampSeconds,
    }));

  const unresolvedTasks: MeetingTask[] = allTasks.filter(
    (t) =>
      (selectedIds.size === 0 || selectedIds.has(t.meetingId)) &&
      (t.status === "pending" || t.status === "in_progress"),
  );

  let summary = `No prior meetings found for "${topic}".`;
  let openQuestions: string[] = [];
  let suggestedTopics: string[] = [`Align on goals and next steps for ${topic}`];

  if (selectedMeetings.length > 0) {
    const generator = getGeminiGenerator();
    const raw = await generator.generateNotesJson({
      systemInstruction: [
        "Generate a concise pre-meeting briefing JSON based ONLY on the provided meeting history, decisions, and unresolved tasks.",
        'Return ONLY JSON: { "summary": string, "openQuestions": string[], "suggestedTopics": string[] }.',
        "Never invent decisions or tasks not present in the context.",
      ].join("\n"),
      userPrompt: JSON.stringify(
        {
          topic,
          relatedMeetings: selectedMeetings.map((m) => ({
            title: m.title,
            date: m.createdAt,
            summary: m.notes?.summary ?? "",
          })),
          previousDecisions,
          unresolvedTasks: unresolvedTasks.map((t) => ({
            title: t.title,
            assignee: t.assignee,
            deadline: t.deadline,
          })),
        },
        null,
        2,
      ),
      responseSchema: BRIEF_GEMINI_SCHEMA,
    });

    try {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
      const parsed = briefOutputSchema.parse(JSON.parse(cleaned));
      summary = parsed.summary;
      openQuestions = parsed.openQuestions;
      suggestedTopics = parsed.suggestedTopics;
    } catch (err) {
      throw new AiGenerationError(
        `Invalid Meeting Brief JSON from Gemini: ${err instanceof Error ? err.message : "Parse error"}`,
      );
    }
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_briefs")
    .insert({
      id: randomUUID(),
      meeting_id: params.meetingId ?? null,
      user_id: params.userId ?? null,
      anonymous_session_id: params.anonymousSessionId ?? null,
      topic,
      summary,
      previous_decisions_json: previousDecisions,
      unresolved_tasks_json: unresolvedTasks,
      open_questions_json: openQuestions,
      suggested_topics_json: suggestedTopics,
      source_meeting_ids: selectedMeetings.map((m) => m.meetingId),
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to save meeting brief: ${error?.message ?? "No row"}`);
  }

  const row = data as BriefRow;
  return {
    id: row.id,
    topic: row.topic,
    summary: row.summary,
    previousDecisions: row.previous_decisions_json ?? [],
    unresolvedTasks: row.unresolved_tasks_json ?? [],
    openQuestions: row.open_questions_json ?? [],
    suggestedTopics: row.suggested_topics_json ?? [],
    sourceMeetings: selectedMeetings.map((m) => ({
      meetingId: m.meetingId,
      title: m.title,
      createdAt: m.createdAt,
    })),
    createdAt: row.created_at,
  };
}

export async function listMeetingBriefs(filter: {
  userId?: string | null;
  anonymousSessionId?: string | null;
} = {}): Promise<MeetingBrief[]> {
  const supabase = getSupabaseClient();
  let query = supabase
    .from("meeting_briefs")
    .select("*")
    .order("created_at", { ascending: false });

  if (filter.userId) query = query.eq("user_id", filter.userId);
  else if (filter.anonymousSessionId) query = query.eq("anonymous_session_id", filter.anonymousSessionId);

  const { data, error } = await query;
  if (error) throw new DatabaseError(`Failed to list briefs: ${error.message}`);

  return ((data ?? []) as BriefRow[]).map((row) => ({
    id: row.id,
    topic: row.topic,
    summary: row.summary,
    previousDecisions: row.previous_decisions_json ?? [],
    unresolvedTasks: row.unresolved_tasks_json ?? [],
    openQuestions: row.open_questions_json ?? [],
    suggestedTopics: row.suggested_topics_json ?? [],
    sourceMeetings: (row.source_meeting_ids ?? []).map((id) => ({
      meetingId: id,
      title: "Related Meeting",
      createdAt: row.created_at,
    })),
    createdAt: row.created_at,
  }));
}
