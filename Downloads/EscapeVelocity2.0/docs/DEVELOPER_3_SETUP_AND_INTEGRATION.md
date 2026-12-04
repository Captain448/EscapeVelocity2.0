# Vinxa Web — Developer 3 Setup, API, and Integration Guide

This document covers Developer 3's persistence, AI meeting notes, sharing, and REST API implementation in `backend/` and `shared/contracts/`.

> **Authoritative specification:** [03-developer-3-database-ai-sharing.md](./03-developer-3-database-ai-sharing.md)

---

## 1. Environment Variables (Backend Only)

Create `backend/.env` based on `backend/.env.example`.

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | Optional (default `4000`) | HTTP port when running Developer 3 REST API standalone |
| `CORS_ORIGIN` | Recommended | Comma-separated allowed frontend origins (e.g. `http://localhost:3000,https://vinxa.vercel.app`) |
| `PUBLIC_APP_URL` | Recommended | Public frontend origin used to build share URLs (`${PUBLIC_APP_URL}/share/${token}`; falls back to `/share/${token}` when unset) |
| `SUPABASE_URL` | **Yes** (live DB) | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Yes** (live DB) | Supabase service-role secret key (**backend-only**, never expose to `frontend/`) |
| `GEMINI_API_KEY` | **Yes** (live AI) | Google Gemini API key (**backend-only**, never expose to `frontend/`) |
| `GEMINI_MODEL` | Optional (default `gemini-2.5-flash`) | Gemini model name for structured JSON notes extraction |
| `SUPABASE_REQUEST_TIMEOUT_MS` | Optional (default `8000`) | Fetch timeout for Supabase requests so DB stalls do not block WebSocket audio processing |
| `GEMINI_REQUEST_TIMEOUT_MS` | Optional (default `30000`) | Timeout for Gemini API requests |

---

## 2. Supabase Database Setup & Migrations

### Schema & Migration Files
- Canonical schema: `backend/src/database/schema.sql`
- Versioned initial migration: `backend/src/database/migrations/001_initial_schema.sql`

### Tables Created
1. `schema_migrations`: tracks applied schema version (`001_initial_schema`).
2. `meetings`: stores `id` (UUID), `title`, `status`, `created_at`, `ended_at`, `duration_seconds`, `share_token` (unique), `share_revoked_at`, `notes_json` (JSONB).
3. `speakers`: stores `(meeting_id, speaker_id)` unique pairs and `display_name` (defaults to `"Speaker 1"`, `"Speaker 2"`, etc.).
4. `transcript_segments`: stores finalized segments with server-generated `id` (UUID PK for idempotent upserts), `meeting_id` FK (`ON DELETE CASCADE`), nullable `speaker_id`, `text`, `start_time`, and `end_time`.

### Indexes & Security
- `idx_transcript_segments_meeting_start` on `transcript_segments(meeting_id, start_time)` for fast chronological reads.
- `idx_meetings_share_token` partial index on `meetings(share_token)` where `share_token is not null`.
- `idx_speakers_meeting_speaker` on `speakers(meeting_id, speaker_id)`.
- Row Level Security (RLS) is enabled on all tables with no permissive `anon`/`authenticated` policies; backend queries use `SUPABASE_SERVICE_ROLE_KEY` exclusively.

### Applying the Schema
1. Open the Supabase SQL Editor for your project.
2. Execute `backend/src/database/migrations/001_initial_schema.sql` (safe and idempotent via `if not exists` / `on conflict do nothing`).
3. Verify `select * from schema_migrations;` returns `001_initial_schema`.

---

## 3. Database Service Functions (`backend/src/database/`)

All functions validate inputs with Zod (`ValidationError` on invalid input, `NotFoundError` when a meeting is missing, `DatabaseError` on Supabase errors):

- `createMeeting(input: { title?: string }): Promise<{ meetingId: string; title: string }>`
  - Creates a meeting in status `"created"`. Empty/missing titles default to `"Untitled meeting"`.
- `setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void>`
  - Updates `status`, populates `ended_at` for post-recording statuses, and computes `duration_seconds` from finalized segments when transitioning to `transcript_ready`, `completed`, or `summary_failed`.
- `saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void>`
  - Rejects interim segments (`isFinal !== true`).
  - Uses idempotent `upsert` on `id` with `ignoreDuplicates: true` so retries never create duplicate rows.
  - Auto-creates default speaker label `Speaker ${speakerId + 1}` when a non-null `speakerId` is first seen (`ignoreDuplicates: true` so custom speaker names are preserved).
  - Handles `speakerId: null` cleanly without inserting a speaker row.
- `saveSpeaker(meetingId: string, speaker: Speaker): Promise<void>`
  - Upserts `(meeting_id, speaker_id)` to store/update `displayName`.
- `getFinalTranscript(meetingId: string): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }>`
  - Returns finalized segments sorted chronologically by `startTime` (tie-broken by `endTime`, `id`) and speakers sorted by `speakerId`.

---

## 4. Gemini AI Notes Generation (`backend/src/ai/`)

- `generateAndSaveNotes(meetingId: string): Promise<{ notes: MeetingNotes; shareUrl: string }>`

Workflow:
1. Validates `meetingId` and verifies meeting existence.
2. Transitions status to `"generating_notes"`.
3. Retrieves finalized chronological segments and speaker labels from Supabase.
4. Formats lines with timestamps (`[start_s - end_s] Speaker N: text`; `Unknown speaker` when `speakerId` is `null`).
5. For transcripts exceeding `28,000` characters, chunks chronologically without truncating any segment, extracts partial `MeetingNotes` per chunk, and consolidates via Gemini.
6. Calls `@google/genai` from the backend with strict JSON output schema (`responseMimeType: "application/json"`, `responseSchema`).
7. Validates parsed output against `meetingNotesSchema` (Zod):
   - `summary: string`
   - `decisions: { text, timestamp: number | null, status: "confirmed" | "proposed" | "conditional" | "unclear" }[]`
   - `actionItems: { task, assignee: string | null, deadline: string | null, timestamp: number | null }[]`
8. Performs at most **one** controlled repair call if Gemini output is malformed.
9. Generates a 256-bit `crypto.randomBytes(32).toString("base64url")` share token (or reuses an active non-revoked token), persists `notes_json` + `share_token`, and sets status `"completed"`.
10. On any Gemini or validation failure: preserves all transcript segments, marks status `"summary_failed"`, and throws `AiGenerationError` so retry remains possible.

---

## 5. Sharing & REST Routes (`backend/src/sharing/` & `backend/src/routes/`)

### Public Service Functions
- `getMeetingForShare(token: string): Promise<PublicMeetingPayload | null>`
- `revokeMeetingShareLink(meetingId: string): Promise<void>`

### HTTP Endpoints (mounted under `/api`)
| Method & Path | Response | Notes |
| :--- | :--- | :--- |
| `POST /api/meetings` | `201`: `{ meetingId, title, status }` | Creates meeting (`CreateMeetingResponse`) |
| `GET /api/meetings/:meetingId` | `200`: `{ meetingId, title, status, createdAt, endedAt, durationSeconds, shareUrl }` | `400` invalid UUID, `404` missing |
| `GET /api/meetings/:meetingId/transcript` | `200`: `{ meetingId, segments, speakers }` | Chronological finalized segments |
| `GET /api/meetings/:meetingId/notes` | `200`: `{ meetingId, status, notes, shareUrl }` | `notes`/`shareUrl` are `null` until generated |
| `POST /api/meetings/:meetingId/notes/retry` | `200`: `{ meetingId, status: "completed", notes, shareUrl }` | Retries notes generation after `summary_failed` |
| `POST /api/meetings/:meetingId/share/revoke` | `200`: `{ meetingId, revoked: true }` | Revokes active share link |
| `GET /api/share/:token` | `200`: `{ title, createdAt, duration, segments, speakers, notes }` | Read-only sanitized public payload; `404` on invalid/unknown/revoked tokens |

---

## 6. Integration Instructions for Developer 2

Developer 2 can import Developer 3's service functions and Express API router directly from `backend/src/index.ts` (no internal HTTP calls):

```ts
import express from "express";
import {
  apiErrorHandler,
  createApiRouter,
  createMeeting,
  generateAndSaveNotes,
  getFinalTranscript,
  saveFinalTranscriptSegment,
  saveSpeaker,
  setMeetingStatus,
} from "./index"; // or "../src" depending on Developer 2's file path

// 1. Mount Developer 3 REST routes onto Developer 2's Express app (do NOT duplicate POST /api/meetings)
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use("/api", createApiRouter());
// Mount Developer 2's /health route and attach ws server on /ws
app.use(apiErrorHandler);

// 2. Call lifecycle functions directly from WebSocket / finalization orchestration:
// On audio.start:
await setMeetingStatus(meetingId, "recording");

// On finalized Deepgram utterance (never on interim results):
await saveFinalTranscriptSegment(finalSegment);

// On audio.stop finalization:
await setMeetingStatus(meetingId, "finalizing");
const { segments } = await getFinalTranscript(meetingId);
await setMeetingStatus(meetingId, "transcript_ready");
// Emit meeting.transcript_ready { segmentCount: segments.length }
// Emit meeting.notes_generating { status: "generating_notes" }
try {
  const { notes, shareUrl } = await generateAndSaveNotes(meetingId);
  // Emit meeting.completed { shareUrl, notes }
} catch (err) {
  // generateAndSaveNotes already marks meeting status = "summary_failed" and preserves transcript
  // Emit meeting.summary_failed { message: "Notes generation failed", transcriptAvailable: true }
}
```

> **Ownership note on `POST /api/meetings`:** Developer 3 has implemented `POST /api/meetings` inside `createMeetingsRouter()`. Developer 2 should mount `createApiRouter()` under `/api` rather than registering a second `POST /api/meetings` handler.

---

## 7. Running Tests & Live Smoke Verification

```bash
cd backend
npm run typecheck
npm run build
npm test
```

When live `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `GEMINI_API_KEY` are configured in `backend/.env` and `001_initial_schema.sql` has been applied:

```bash
cd backend
npm run smoke:live
```
