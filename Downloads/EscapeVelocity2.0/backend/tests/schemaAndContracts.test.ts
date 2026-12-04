import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type {
  CreateMeetingRequest,
  CreateMeetingResponse,
  MeetingStatus,
} from "../../shared/contracts/meeting";
import type { MeetingNotes } from "../../shared/contracts/notes";
import type { Speaker, TranscriptSegment } from "../../shared/contracts/transcript";
import {
  createMeeting,
  generateAndSaveNotes,
  getFinalTranscript,
  getMeetingForShare,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
  type PublicMeetingPayload,
} from "../src";

const REPO_ROOT = path.resolve(__dirname, "..", "..");

describe("Acceptance Test 1 & 23: Supabase Schema Versioning & Shared Service Signatures", () => {
  it("contains versioned SQL schema and initial migration with required tables, FKs, indexes, and RLS", () => {
    const migrationPath = path.join(
      REPO_ROOT,
      "backend",
      "src",
      "database",
      "migrations",
      "001_initial_schema.sql"
    );
    const schemaPath = path.join(REPO_ROOT, "backend", "src", "database", "schema.sql");

    expect(fs.existsSync(migrationPath)).toBe(true);
    expect(fs.existsSync(schemaPath)).toBe(true);

    const migrationSql = fs.readFileSync(migrationPath, "utf8");
    const schemaSql = fs.readFileSync(schemaPath, "utf8");

    for (const sql of [migrationSql, schemaSql]) {
      expect(sql).toMatch(/create table if not exists schema_migrations/i);
      expect(sql).toMatch(/create table if not exists meetings/i);
      expect(sql).toMatch(/create table if not exists speakers/i);
      expect(sql).toMatch(/create table if not exists transcript_segments/i);
      expect(sql).toMatch(/references meetings\(id\) on delete cascade/i);
      expect(sql).toMatch(/unique \(meeting_id, speaker_id\)/i);
      expect(sql).toMatch(/share_token text unique/i);
      expect(sql).toMatch(/idx_transcript_segments_meeting_start/i);
      expect(sql).toMatch(/idx_meetings_share_token/i);
      expect(sql).toMatch(/enable row level security/i);
      expect(sql).toContain("001_initial_schema");
    }
  });

  it("exports backend service functions matching the exact shared TypeScript signatures", () => {
    const _createMeeting: (input: {
      title?: string;
    }) => Promise<{ meetingId: string; title: string }> = createMeeting;

    const _setMeetingStatus: (
      meetingId: string,
      status: MeetingStatus
    ) => Promise<void> = setMeetingStatus;

    const _saveFinalTranscriptSegment: (
      segment: TranscriptSegment
    ) => Promise<void> = saveFinalTranscriptSegment;

    const _saveSpeaker: (
      meetingId: string,
      speaker: Speaker
    ) => Promise<void> = saveSpeaker;

    const _getFinalTranscript: (
      meetingId: string
    ) => Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }> = getFinalTranscript;

    const _generateAndSaveNotes: (
      meetingId: string
    ) => Promise<{ notes: MeetingNotes; shareUrl: string }> = generateAndSaveNotes;

    const _getMeetingForShare: (
      token: string
    ) => Promise<PublicMeetingPayload | null> = getMeetingForShare;

    expect(typeof _createMeeting).toBe("function");
    expect(typeof _setMeetingStatus).toBe("function");
    expect(typeof _saveFinalTranscriptSegment).toBe("function");
    expect(typeof _saveSpeaker).toBe("function");
    expect(typeof _getFinalTranscript).toBe("function");
    expect(typeof _generateAndSaveNotes).toBe("function");
    expect(typeof _getMeetingForShare).toBe("function");

    // Verify frozen contract shapes compile cleanly
    const req: CreateMeetingRequest = { title: "Contract Check" };
    const res: CreateMeetingResponse = {
      meetingId: "11111111-1111-4111-8111-111111111111",
      title: req.title ?? "Untitled meeting",
      status: "created",
    };
    expect(res.status).toBe("created");
  });
});
