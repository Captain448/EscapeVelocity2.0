import { randomUUID } from "node:crypto";
import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import type { TranscriptSegment } from "../../../shared/contracts/transcript";
import type { MeetingTranslation } from "../../../shared/contracts/voxora";
import { getGeminiGenerator } from "../ai/geminiClient";
import { getFinalTranscript, getMeetingById, getSupabaseClient, validateUuid } from "../database";
import { AiGenerationError, DatabaseError, NotFoundError, ValidationError } from "../errors";

interface TranslationRow {
  id: string;
  meeting_id: string;
  segment_id: string;
  source_language: string;
  target_language: string;
  translated_text: string;
  created_at: string;
}

const batchTranslationSchema = z.object({
  translations: z.array(
    z.object({
      segmentId: z.string(),
      translatedText: z.string(),
    }),
  ),
});

const TRANSLATION_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    translations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          segmentId: { type: Type.STRING },
          translatedText: { type: Type.STRING },
        },
        required: ["segmentId", "translatedText"],
      },
    },
  },
  required: ["translations"],
};

function mapTranslationRow(row: TranslationRow): MeetingTranslation {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    segmentId: row.segment_id,
    sourceLanguage: row.source_language,
    targetLanguage: row.target_language,
    translatedText: row.translated_text,
    createdAt: row.created_at,
  };
}

export async function getMeetingTranslations(
  meetingId: string,
  targetLanguage?: string,
): Promise<MeetingTranslation[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const supabase = getSupabaseClient();
  let query = supabase
    .from("meeting_translations")
    .select("*")
    .eq("meeting_id", validMeetingId)
    .order("created_at", { ascending: true });

  if (targetLanguage && targetLanguage.trim()) {
    query = query.eq("target_language", targetLanguage.trim().toLowerCase());
  }

  const { data, error } = await query;
  if (error) {
    throw new DatabaseError(`Failed to load translations: ${error.message}`);
  }
  return ((data ?? []) as TranslationRow[]).map(mapTranslationRow);
}

/**
 * Translates finalized segments into targetLanguage while preserving the original
 * transcript_segments completely unchanged. Skips already translated segments.
 */
export async function translateSegments(params: {
  meetingId: string;
  segments: TranscriptSegment[];
  sourceLanguage: string;
  targetLanguage: string;
}): Promise<MeetingTranslation[]> {
  const validMeetingId = validateUuid(params.meetingId, "meetingId");
  const targetLang = params.targetLanguage.trim().toLowerCase();
  if (!targetLang) {
    throw new ValidationError("Target translation language cannot be empty.");
  }

  const existing = await getMeetingTranslations(validMeetingId, targetLang);
  const existingSegmentIds = new Set(existing.map((t) => t.segmentId));
  const pending = params.segments.filter((s) => s.isFinal && !existingSegmentIds.has(s.id));

  if (pending.length === 0) {
    return existing;
  }

  const generator = getGeminiGenerator();
  const batchSize = 25;
  const supabase = getSupabaseClient();

  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    const raw = await generator.generateNotesJson({
      systemInstruction: [
        `Translate the provided meeting transcript segments into language "${targetLang}".`,
        "Preserve meaning, tone, names, and numbers accurately. Never omit or summarize.",
        'Return ONLY JSON: { "translations": [{ "segmentId": string, "translatedText": string }] }.',
      ].join("\n"),
      userPrompt: JSON.stringify(
        batch.map((s) => ({ segmentId: s.id, text: s.text })),
        null,
        2,
      ),
      responseSchema: TRANSLATION_GEMINI_SCHEMA,
    });

    let parsed: z.infer<typeof batchTranslationSchema>;
    try {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
      parsed = batchTranslationSchema.parse(JSON.parse(cleaned));
    } catch (err) {
      throw new AiGenerationError(
        `Invalid translation JSON from Gemini: ${err instanceof Error ? err.message : "Parse error"}`,
      );
    }

    for (const item of parsed.translations) {
      if (!item.translatedText.trim()) continue;
      const { error } = await supabase.from("meeting_translations").upsert(
        {
          id: randomUUID(),
          meeting_id: validMeetingId,
          segment_id: item.segmentId,
          source_language: params.sourceLanguage || "en",
          target_language: targetLang,
          translated_text: item.translatedText.trim(),
        },
        { onConflict: "segment_id,target_language" },
      );
      if (error) {
        throw new DatabaseError(`Failed to persist translation: ${error.message}`);
      }
    }
  }

  return getMeetingTranslations(validMeetingId, targetLang);
}

export async function translateMeetingTranscript(
  meetingId: string,
  targetLanguage: string,
): Promise<MeetingTranslation[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }
  const { segments } = await getFinalTranscript(validMeetingId);
  return translateSegments({
    meetingId: validMeetingId,
    segments,
    sourceLanguage: meeting.language,
    targetLanguage,
  });
}
