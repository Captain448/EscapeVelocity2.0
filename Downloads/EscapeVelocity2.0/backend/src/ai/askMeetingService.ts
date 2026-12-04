import { randomUUID } from "node:crypto";
import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import type { Speaker, TranscriptSegment } from "../../../shared/contracts/transcript";
import type { MeetingChatMessage, TranscriptCitation } from "../../../shared/contracts/voxora";
import {
  defaultSpeakerDisplayName,
  getFinalTranscript,
  getMeetingById,
  getSupabaseClient,
  validateUuid,
} from "../database";
import { AiGenerationError, DatabaseError, NotFoundError, ValidationError } from "../errors";
import { getGeminiGenerator } from "../ai/geminiClient";

const NOT_DISCUSSED_FALLBACK = "This was not discussed in the available transcript.";

interface ChatMessageRow {
  id: string;
  meeting_id: string;
  user_id: string | null;
  anonymous_session_id: string | null;
  role: "user" | "assistant";
  content: string;
  citations_json: TranscriptCitation[];
  created_at: string;
}

const askAnswerSchema = z.object({
  hasEvidence: z.boolean(),
  answer: z.string().trim().min(1),
  citations: z
    .array(
      z.object({
        segmentId: z.string(),
        speakerLabel: z.string(),
        startTime: z.number(),
        excerpt: z.string(),
      }),
    )
    .default([]),
});

const ASK_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    hasEvidence: { type: Type.BOOLEAN },
    answer: { type: Type.STRING },
    citations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          segmentId: { type: Type.STRING },
          speakerLabel: { type: Type.STRING },
          startTime: { type: Type.NUMBER },
          excerpt: { type: Type.STRING },
        },
        required: ["segmentId", "speakerLabel", "startTime", "excerpt"],
      },
    },
  },
  required: ["hasEvidence", "answer", "citations"],
};

function mapChatRow(row: ChatMessageRow): MeetingChatMessage {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    role: row.role,
    content: row.content,
    citations: Array.isArray(row.citations_json) ? row.citations_json : [],
    createdAt: row.created_at,
  };
}

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

/**
 * Retrieves the most relevant chronological transcript segments for a question.
 * Keeps up to 40 segments so short meetings include full context while long meetings
 * surface top matching segments + chronological neighbors.
 */
export function retrieveRelevantSegments(
  question: string,
  segments: TranscriptSegment[],
  speakers: Speaker[],
  maxSegments = 40,
): Array<{ segment: TranscriptSegment; speakerLabel: string }> {
  const speakerMap = new Map<number, string>();
  for (const s of speakers) speakerMap.set(s.speakerId, s.displayName);

  const labelFor = (speakerId: number | null) =>
    speakerId === null
      ? "Unknown speaker"
      : speakerMap.get(speakerId) ?? defaultSpeakerDisplayName(speakerId);

  if (segments.length <= maxSegments) {
    return segments.map((segment) => ({ segment, speakerLabel: labelFor(segment.speakerId) }));
  }

  const terms = tokenizeQuery(question);
  const scored = segments.map((segment, index) => {
    const lower = segment.text.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (lower.includes(term)) score += 2;
    }
    return { index, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const pickedIndices = new Set<number>();
  for (const item of scored.slice(0, 16)) {
    for (let offset = -1; offset <= 1; offset += 1) {
      const idx = item.index + offset;
      if (idx >= 0 && idx < segments.length && pickedIndices.size < maxSegments) {
        pickedIndices.add(idx);
      }
    }
  }

  return [...pickedIndices]
    .sort((a, b) => a - b)
    .map((idx) => ({
      segment: segments[idx],
      speakerLabel: labelFor(segments[idx].speakerId),
    }));
}

export async function getMeetingChatHistory(meetingId: string): Promise<MeetingChatMessage[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from("meeting_chat_messages")
    .select("*")
    .eq("meeting_id", validMeetingId)
    .order("created_at", { ascending: true });

  if (error) {
    throw new DatabaseError(`Failed to load meeting chat history: ${error.message}`);
  }

  return ((data ?? []) as ChatMessageRow[]).map(mapChatRow);
}

export async function askMeetingQuestion(
  meetingId: string,
  question: string,
): Promise<{ userMessage: MeetingChatMessage; assistantMessage: MeetingChatMessage }> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const trimmedQuestion = question?.trim();
  if (!trimmedQuestion) {
    throw new ValidationError("Question cannot be empty.");
  }

  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const { segments, speakers } = await getFinalTranscript(validMeetingId);
  const history = await getMeetingChatHistory(validMeetingId);

  const supabase = getSupabaseClient();
  const { data: userRow, error: userErr } = await supabase
    .from("meeting_chat_messages")
    .insert({
      id: randomUUID(),
      meeting_id: validMeetingId,
      user_id: meeting.userId,
      anonymous_session_id: meeting.anonymousSessionId,
      role: "user",
      content: trimmedQuestion,
      citations_json: [],
    })
    .select("*")
    .single();

  if (userErr || !userRow) {
    throw new DatabaseError(`Failed to save user chat message: ${userErr?.message ?? "No row"}`);
  }

  let answerText = NOT_DISCUSSED_FALLBACK;
  let citations: TranscriptCitation[] = [];

  if (segments.length > 0) {
    const retrieved = retrieveRelevantSegments(trimmedQuestion, segments, speakers);
    const contextBlock = retrieved
      .map(
        ({ segment, speakerLabel }) =>
          `[segmentId=${segment.id} | start=${segment.startTime}s | ${speakerLabel}]: ${segment.text}`,
      )
      .join("\n");

    const recentHistory = history
      .slice(-6)
      .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
      .join("\n");

    const generator = getGeminiGenerator();
    const raw = await generator.generateNotesJson({
      systemInstruction: [
        "You are VOXORA Ask Meeting AI. Answer questions ONLY using the provided transcript evidence.",
        'Return ONLY valid JSON: { "hasEvidence": boolean, "answer": string, "citations": [{ "segmentId": string, "speakerLabel": string, "startTime": number, "excerpt": string }] }.',
        `If the transcript does not contain evidence to answer the question, set hasEvidence=false and answer="${NOT_DISCUSSED_FALLBACK}".`,
        "Never invent decisions, numbers, names, or deadlines not present in the transcript.",
      ].join("\n"),
      userPrompt: [
        recentHistory ? `Recent conversation:\n${recentHistory}\n` : "",
        `Transcript evidence:\n${contextBlock}\n`,
        `Question: ${trimmedQuestion}`,
      ].join("\n"),
      responseSchema: ASK_GEMINI_SCHEMA,
    });

    try {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
      const parsed = askAnswerSchema.parse(JSON.parse(cleaned));
      if (!parsed.hasEvidence) {
        answerText = NOT_DISCUSSED_FALLBACK;
        citations = [];
      } else {
        answerText = parsed.answer;
        citations = parsed.citations;
      }
    } catch (err) {
      throw new AiGenerationError(
        `Invalid Ask AI JSON response: ${err instanceof Error ? err.message : "Parse error"}`,
      );
    }
  }

  const { data: assistantRow, error: asstErr } = await supabase
    .from("meeting_chat_messages")
    .insert({
      id: randomUUID(),
      meeting_id: validMeetingId,
      user_id: meeting.userId,
      anonymous_session_id: meeting.anonymousSessionId,
      role: "assistant",
      content: answerText,
      citations_json: citations,
    })
    .select("*")
    .single();

  if (asstErr || !assistantRow) {
    throw new DatabaseError(
      `Failed to save assistant chat message: ${asstErr?.message ?? "No row"}`,
    );
  }

  return {
    userMessage: mapChatRow(userRow as ChatMessageRow),
    assistantMessage: mapChatRow(assistantRow as ChatMessageRow),
  };
}
