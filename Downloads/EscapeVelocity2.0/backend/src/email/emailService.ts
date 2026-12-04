import { randomUUID } from "node:crypto";
import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import type { EmailTone, FollowUpEmail } from "../../../shared/contracts/voxora";
import { getGeminiGenerator } from "../ai/geminiClient";
import { getMeetingById, getSupabaseClient, validateUuid } from "../database";
import { AiGenerationError, DatabaseError, NotFoundError, ValidationError } from "../errors";
import { listDecisions, listTasks } from "../tasks";

interface MeetingEmailRow {
  id: string;
  meeting_id: string;
  tone: EmailTone;
  subject: string;
  body: string;
  created_at: string;
  updated_at: string;
}

const VALID_TONES = new Set<EmailTone>(["professional", "concise", "friendly", "executive"]);

const emailOutputSchema = z.object({
  subject: z.string().trim().min(1),
  body: z.string().trim().min(1),
});

const EMAIL_GEMINI_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    subject: { type: Type.STRING },
    body: { type: Type.STRING },
  },
  required: ["subject", "body"],
};

function mapEmailRow(row: MeetingEmailRow): FollowUpEmail {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    tone: row.tone,
    subject: row.subject,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listFollowUpEmails(meetingId: string): Promise<FollowUpEmail[]> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_emails")
    .select("*")
    .eq("meeting_id", validMeetingId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new DatabaseError(`Failed to load follow-up emails: ${error.message}`);
  }
  return ((data ?? []) as MeetingEmailRow[]).map(mapEmailRow);
}

export async function generateFollowUpEmail(
  meetingId: string,
  tone: EmailTone = "professional",
): Promise<FollowUpEmail> {
  const validMeetingId = validateUuid(meetingId, "meetingId");
  if (!VALID_TONES.has(tone)) {
    throw new ValidationError("Invalid email tone.");
  }

  const meeting = await getMeetingById(validMeetingId);
  if (!meeting) {
    throw new NotFoundError(`Meeting ${validMeetingId} not found.`);
  }

  const [tasks, decisions] = await Promise.all([
    listTasks({ meetingId: validMeetingId }),
    listDecisions({ meetingId: validMeetingId }),
  ]);

  const context = {
    title: meeting.title,
    summary: meeting.notes?.summary ?? "No summary recorded yet.",
    decisions:
      decisions.length > 0
        ? decisions.map((d) => ({ text: d.text, status: d.status }))
        : (meeting.notes?.decisions ?? []),
    actionItems:
      tasks.length > 0
        ? tasks
            .filter((t) => t.status !== "dismissed")
            .map((t) => ({
              task: t.title,
              assignee: t.assignee,
              deadline: t.deadline,
              status: t.status,
            }))
        : (meeting.notes?.actionItems ?? []),
  };

  const generator = getGeminiGenerator();
  const raw = await generator.generateNotesJson({
    systemInstruction: [
      `Draft a ${tone} post-meeting follow-up email as JSON: { "subject": string, "body": string }.`,
      "Rules:",
      "- Use ONLY verified information from the provided summary, decisions, and action items.",
      "- NEVER invent recipient names, email addresses, owners, or deadlines.",
      "- Use placeholders like [Recipient Name] only if greeting needs one; never fabricate email addresses.",
      "- Clearly include confirmed decisions and agreed action items with known assignees/deadlines.",
    ].join("\n"),
    userPrompt: `Meeting details:\n${JSON.stringify(context, null, 2)}`,
    responseSchema: EMAIL_GEMINI_SCHEMA,
  });

  let parsed: { subject: string; body: string };
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
    parsed = emailOutputSchema.parse(JSON.parse(cleaned));
  } catch (err) {
    throw new AiGenerationError(
      `Invalid follow-up email JSON from Gemini: ${err instanceof Error ? err.message : "Parse error"}`,
    );
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_emails")
    .insert({
      id: randomUUID(),
      meeting_id: validMeetingId,
      tone,
      subject: parsed.subject,
      body: parsed.body,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new DatabaseError(`Failed to save follow-up email: ${error?.message ?? "No row"}`);
  }

  return mapEmailRow(data as MeetingEmailRow);
}

export async function updateFollowUpEmail(
  emailId: string,
  patch: Partial<{ subject: string; body: string }>,
): Promise<FollowUpEmail> {
  const validId = validateUuid(emailId, "emailId");
  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.subject !== undefined) {
    const s = patch.subject.trim();
    if (!s) throw new ValidationError("Email subject cannot be empty.");
    updatePayload.subject = s;
  }
  if (patch.body !== undefined) {
    const b = patch.body.trim();
    if (!b) throw new ValidationError("Email body cannot be empty.");
    updatePayload.body = b;
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("meeting_emails")
    .update(updatePayload)
    .eq("id", validId)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new DatabaseError(`Failed to update follow-up email: ${error.message}`);
  }
  if (!data) {
    throw new NotFoundError(`Email ${validId} not found.`);
  }
  return mapEmailRow(data as MeetingEmailRow);
}
