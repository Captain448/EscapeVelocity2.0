import type { MeetingNotes } from "../../../shared/contracts/notes";
import {
  getFinalTranscript,
  getMeetingById,
  saveMeetingNotesAndShareToken,
  setMeetingStatus,
  validateUuid,
} from "../database";
import { AiGenerationError, AppError, NotFoundError } from "../errors";
import { buildShareUrl, generateShareToken } from "../sharing";
import { syncNotesActionItemsToTasks, syncNotesDecisions } from "../tasks";
import { indexMeetingForMemory } from "../memory/memoryService";
import {
  getGeminiGenerator,
  MEETING_NOTES_RESPONSE_SCHEMA,
  type GeminiJsonGenerator,
} from "./geminiClient";
import { parseAndValidateMeetingNotes } from "./notesSchema";
import {
  buildConsolidationPrompt,
  buildNotesSystemInstruction,
  buildNotesUserPrompt,
  buildRepairPrompt,
  chunkTranscriptLines,
  formatTranscriptLines,
} from "./promptBuilder";

const MAX_SINGLE_PASS_CHARS = 28000;

async function generateValidatedNotesWithSingleRepair(
  generator: GeminiJsonGenerator,
  systemInstruction: string,
  userPrompt: string
): Promise<MeetingNotes> {
  const firstRaw = await generator.generateNotesJson({
    systemInstruction,
    userPrompt,
    responseSchema: MEETING_NOTES_RESPONSE_SCHEMA,
  });

  const firstAttempt = parseAndValidateMeetingNotes(firstRaw);
  if (firstAttempt.success) {
    return firstAttempt.data;
  }

  // Controlled single repair attempt for malformed LLM JSON/schema output
  const repairedRaw = await generator.generateNotesJson({
    systemInstruction,
    userPrompt: buildRepairPrompt(firstRaw, firstAttempt.error),
    responseSchema: MEETING_NOTES_RESPONSE_SCHEMA,
  });

  const repairAttempt = parseAndValidateMeetingNotes(repairedRaw);
  if (repairAttempt.success) {
    return repairAttempt.data;
  }

  throw new AiGenerationError(
    `Gemini output remained invalid after one repair attempt: ${repairAttempt.error}`
  );
}

/**
 * Generates structured MeetingNotes from finalized transcript segments via Gemini,
 * validates against the MeetingNotes contract, persists notes and a secure share token,
 * and marks the meeting completed. On AI failure, preserves the transcript and marks
 * the meeting summary_failed so it can be retried later.
 */
export async function generateAndSaveNotes(
  meetingId: string
): Promise<{ notes: MeetingNotes; shareUrl: string }> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const meeting = await getMeetingById(validMeetingId);

  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  await setMeetingStatus(validMeetingId, "generating_notes");

  try {
    const { segments, speakers } = await getFinalTranscript(validMeetingId);

    let notes: MeetingNotes;

    if (segments.length === 0) {
      notes = {
        summary: "No finalized speech was captured during this meeting.",
        decisions: [],
        actionItems: [],
      };
    } else {
      const generator = getGeminiGenerator();
      const systemInstruction = buildNotesSystemInstruction();
      const formattedLines = formatTranscriptLines(segments, speakers);
      const chunks = chunkTranscriptLines(formattedLines, MAX_SINGLE_PASS_CHARS);

      if (chunks.length === 1) {
        notes = await generateValidatedNotesWithSingleRepair(
          generator,
          systemInstruction,
          buildNotesUserPrompt(chunks[0])
        );
      } else {
        const chunkNotes: MeetingNotes[] = [];
        for (let i = 0; i < chunks.length; i += 1) {
          const partial = await generateValidatedNotesWithSingleRepair(
            generator,
            systemInstruction,
            buildNotesUserPrompt(chunks[i], { index: i, total: chunks.length })
          );
          chunkNotes.push(partial);
        }

        notes = await generateValidatedNotesWithSingleRepair(
          generator,
          systemInstruction,
          buildConsolidationPrompt(chunkNotes)
        );
      }
    }

    const candidateToken = generateShareToken();
    const { shareToken } = await saveMeetingNotesAndShareToken(validMeetingId, notes, candidateToken);

    // Best-effort secondary intelligence sync: never fail notes completion if secondary indexing errs
    try {
      await Promise.all([
        syncNotesActionItemsToTasks(validMeetingId, notes),
        syncNotesDecisions(validMeetingId, notes),
        indexMeetingForMemory(validMeetingId),
      ]);
    } catch (syncError) {
      console.warn(
        `[ai] secondary intelligence sync warning for meetingId=${validMeetingId}: ${
          syncError instanceof Error ? syncError.message : String(syncError)
        }`,
      );
    }

    return {
      notes,
      shareUrl: buildShareUrl(shareToken),
    };
  } catch (error) {
    const diagnostic = error instanceof Error ? error.message : "Unknown notes generation error";
    console.error(`[ai] generateAndSaveNotes failed for meetingId=${validMeetingId}: ${diagnostic}`);

    try {
      await setMeetingStatus(validMeetingId, "summary_failed");
    } catch (statusError) {
      const statusMsg = statusError instanceof Error ? statusError.message : "Unknown status error";
      console.error(
        `[ai] failed to mark summary_failed for meetingId=${validMeetingId}: ${statusMsg}`
      );
    }

    if (error instanceof AppError && !(error instanceof AiGenerationError)) {
      throw error;
    }

    if (error instanceof AiGenerationError) {
      throw error;
    }

    throw new AiGenerationError(`Failed to generate meeting notes: ${diagnostic}`);
  }
}
