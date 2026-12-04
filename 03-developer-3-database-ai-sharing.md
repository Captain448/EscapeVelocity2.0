# Developer 3 --- Database, AI Meeting Notes, Sharing, and Persistence

You own persistence and meeting intelligence. Your goal is to accept
finalized transcript segments, store them safely, generate structured
meeting notes after recording stops, and expose a read-only share link.

## Shared project decisions

### Product scope

Vinxa is a browser-based meeting companion. It does **not** host video
calls. A user can record: - Microphone audio. - Audio from a shared
browser tab (for example, a Google Meet tab). - Optionally both sources
mixed into one stream.

The browser tab's audio does not automatically contain the local
microphone. For a complete meeting capture, request both sources and mix
them in the browser with the Web Audio API. Remote participants are
generally heard through the shared meeting tab; the local participant is
captured through the microphone. Recommend headphones to reduce echo and
duplicate speech.

### Must-ship outcomes

1.  Microphone recording.
2.  Shared browser-tab audio recording.
3.  Streaming transcript with an end-to-end target of under two seconds
    under normal conditions.
4.  Speaker labels and timestamps on finalized transcript lines.
5.  Summary, decisions, and action items after recording stops.
6.  Shareable read-only notes URL.
7.  Desktop Chrome and Edge support.

### Agreed stack

-   Frontend: Next.js + TypeScript.
-   Backend: Node.js + Express + `ws` WebSocket server.
-   Speech: Deepgram streaming API with interim results and diarization
    enabled.
-   LLM: Gemini API, called only after transcript finalization.
-   Database: Supabase PostgreSQL.
-   Hosting: Vercel (frontend), Render persistent web service (backend),
    Supabase (database).
-   No VM, Kubernetes, separate microservices, or video-conferencing
    implementation.

### Monorepo layout and ownership

``` text
vinxa/
  frontend/                 # Developer 1 owns
  backend/
    src/
      websocket/            # Developer 2 owns
      transcription/        # Developer 2 owns
      meetings/             # Developer 2 owns lifecycle/orchestration
      database/             # Developer 3 owns
      ai/                   # Developer 3 owns
      sharing/              # Developer 3 owns
      routes/               # Developer 3 owns REST routes
  shared/
    contracts/              # Shared; changes require team agreement
  README.md
```

Ownership boundaries: - Developer 1 owns all frontend screens, browser
capture, audio mixing, and browser WebSocket client. - Developer 2 owns
the WebSocket server, speech-provider connection, transcript event
normalization, and recording finalization orchestration. - Developer 3
owns Supabase schema/repositories, AI summarization, meeting persistence
functions, REST read/share routes, and share-token generation. -
Developer 2 calls Developer 3's backend service functions through agreed
TypeScript interfaces. Do not create internal HTTP calls between modules
unless the team explicitly chooses that alternative. - All developers
may read shared contracts, but nobody changes them unilaterally.

### Shared TypeScript contracts

Create these in `shared/contracts/`. Use these names and field names
exactly unless the team agrees to a coordinated change.

`meeting.ts`

``` ts
export type RecordingSourceMode = "microphone" | "tab" | "combined";

export type MeetingStatus =
  | "created"
  | "recording"
  | "finalizing"
  | "transcript_ready"
  | "generating_notes"
  | "completed"
  | "summary_failed"
  | "error";

export interface CreateMeetingRequest {
  title?: string;
}

export interface CreateMeetingResponse {
  meetingId: string;
  title: string;
  status: MeetingStatus;
}
```

`transcript.ts`

``` ts
export interface TranscriptSegment {
  id: string;                 // Stable server-generated UUID
  meetingId: string;
  speakerId: number | null;   // Provider diarization ID; may be null
  text: string;
  startTime: number;          // Seconds from start of meeting
  endTime: number;            // Seconds from start of meeting
  isFinal: boolean;
}

export interface Speaker {
  speakerId: number;
  displayName: string;        // Default: "Speaker 1", etc.
}
```

`notes.ts`

``` ts
export interface MeetingDecision {
  text: string;
  timestamp: number | null;
  status: "confirmed" | "proposed" | "conditional" | "unclear";
}

export interface MeetingActionItem {
  task: string;
  assignee: string | null;
  deadline: string | null;
  timestamp: number | null;
}

export interface MeetingNotes {
  summary: string;
  decisions: MeetingDecision[];
  actionItems: MeetingActionItem[];
}
```

`websocket-events.ts`

``` ts
export interface AudioStartMessage {
  type: "audio.start";
  meetingId: string;
  audio: {
    mimeType: string;          // Actual MediaRecorder output MIME type
    sourceMode: "microphone" | "tab" | "combined";
    sampleRate?: number;
    channels?: number;
  };
}

export interface AudioStopMessage {
  type: "audio.stop";
  meetingId: string;
}

export interface ServerEvent<T = unknown> {
  type: string;
  meetingId: string;
  payload?: T;
  message?: string;
  code?: string;
}
```

### WebSocket protocol (frozen)

Endpoint: `wss://<backend-host>/ws`

1.  Client opens WebSocket.
2.  Client sends JSON `AudioStartMessage`.
3.  Server validates meeting ID/status and opens Deepgram connection.
4.  Server sends `recording.status` with `{ "status": "recording" }`
    only when the speech connection is ready.
5.  Client sends audio as **binary WebSocket frames**. Do not Base64
    encode audio.
6.  Server sends transcript/status events as JSON text frames.
7.  Client sends JSON `AudioStopMessage`.
8.  Server stops accepting new audio, flushes/finishes the speech
    stream, waits for final transcript events, persists all final
    segments, then calls the notes workflow.
9.  Server emits completion/failure events.

Client-to-server messages: - JSON `audio.start`: fields exactly as
`AudioStartMessage`. - Binary frame: one audio chunk in the declared
MIME/encoding. No JSON wrapper. - JSON `audio.stop`: fields exactly as
`AudioStopMessage`.

Server-to-client event names: - `recording.status` payload
`{ status: "connecting" | "recording" | "finalizing" | "completed" | "error" }` -
`transcript.interim` payload `{ segment: TranscriptSegment }` -
`transcript.final` payload `{ segment: TranscriptSegment }` -
`meeting.transcript_ready` payload `{ segmentCount: number }` -
`meeting.notes_generating` payload `{ status: "generating_notes" }` -
`meeting.completed` payload
`{ shareUrl: string, notes: MeetingNotes }` - `meeting.summary_failed`
payload `{ message: string, transcriptAvailable: true }` -
`meeting.error` payload
`{ code: string, message: string, recoverable: boolean }`

All server events include top-level `type` and `meetingId`. For errors,
use the top-level `code` and `message` if needed; keep payload shape
consistent with the examples.

### REST contract

Backend base URL is configured through `NEXT_PUBLIC_API_URL`.

-   `POST /api/meetings` body `{ "title": "..." }`; returns
    `CreateMeetingResponse`.
-   `GET /api/meetings/:meetingId` returns meeting metadata/status.
-   `GET /api/meetings/:meetingId/transcript` returns
    `{ meetingId, segments: TranscriptSegment[], speakers: Speaker[] }`.
-   `GET /api/meetings/:meetingId/notes` returns
    `{ meetingId, status, notes: MeetingNotes | null, shareUrl: string | null }`.
-   `GET /api/share/:token` returns the read-only public meeting
    payload:
    `{ title, createdAt, duration, segments, speakers, notes }`. It must
    not expose internal database fields, API keys, or raw audio.
-   `POST /api/meetings/:meetingId/stop` is optional if stopping is
    performed entirely over WebSocket; do not implement both paths with
    conflicting semantics.

### Backend service interface between Developer 2 and Developer 3

Developer 3 exports functions from backend modules; Developer 2 calls
them directly:

``` ts
createMeeting(input: { title?: string }): Promise<{ meetingId: string; title: string }>;
setMeetingStatus(meetingId: string, status: MeetingStatus): Promise<void>;
saveFinalTranscriptSegment(segment: TranscriptSegment): Promise<void>; // idempotent
saveSpeaker(meetingId: string, speaker: Speaker): Promise<void>;
getFinalTranscript(meetingId: string): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }>;
generateAndSaveNotes(meetingId: string): Promise<{ notes: MeetingNotes; shareUrl: string }>;
getMeetingForShare(token: string): Promise<PublicMeetingPayload | null>;
```

If the exact function signatures need adjustment, discuss once and
update shared types before implementation.

### Data and lifecycle rules

-   Persist finalized transcript segments incrementally; never wait
    until the meeting ends to save all transcript data.
-   Do not persist interim transcript events.
-   Interim text is provisional and may change. Frontend should display
    it separately and replace/remove it when a final segment arrives.
-   Final segments must have stable IDs and be saved idempotently
    (unique constraint on `id`, or `(meeting_id, id)`).
-   Timestamps are seconds relative to the meeting start, not wall-clock
    timestamps.
-   Provider speaker IDs are not real names. Display "Speaker 1",
    "Speaker 2"; allow rename only if time permits.
-   Do not assume diarization is perfect, especially with overlapping
    voices, echo, or mixed audio.
-   LLM output must be schema-validated. Never invent an owner,
    deadline, or confirmed decision. Use `null` or an appropriate
    uncertainty status.
-   Save transcript before generating notes. If Gemini fails, retain
    transcript and mark `summary_failed`; allow retry.
-   A share token must be cryptographically random and unguessable.
    Anyone possessing the link can read the shared notes; make this
    explicit in UI.
-   No raw audio storage is required for the MVP.
-   Show an obvious recording indicator and obtain participant consent.

### Audio capture and format caveats

-   `getUserMedia()` captures microphone audio;
    `getDisplayMedia({ video: true, audio: true })` requests display/tab
    capture. The user must explicitly select a browser tab and enable
    tab audio in the browser picker.
-   A tab audio track is not the local microphone. Capture both
    separately for combined mode.
-   Check `stream.getAudioTracks().length` before starting. Handle
    permission cancellation and track `ended`.
-   For combined mode, mix sources with `AudioContext` and
    `MediaStreamAudioDestinationNode`. Ensure each source is connected
    once. Recommend headphones to reduce echo/duplicate speech.
-   MediaRecorder MIME support differs. Check
    `MediaRecorder.isTypeSupported()` and send the actual
    `recorder.mimeType` in `audio.start`.
-   Confirm the selected Deepgram streaming model/configuration accepts
    the chosen encoded audio format. Do not blindly assume WebM/Opus
    chunks work with every configuration.
-   Keep chunking consistent. Use binary WebSocket frames; do not Base64
    encode.
-   If using MediaRecorder, test actual emitted chunks with the chosen
    provider. If the provider requires raw PCM, use an AudioWorklet/Web
    Audio PCM path instead of trying to relabel encoded bytes.
-   For combined streams, AudioContext may resample inputs to its
    context sample rate. Report actual output format accurately.
-   Browser tab sharing requires a secure context (HTTPS in production;
    localhost for development) and a user gesture.
-   Initially target desktop Chrome and Edge only. Test both separately.
-   Browser capture availability depends on what the user selects and
    browser support; never claim audio is present until the audio track
    is verified.

### Deployment decisions

-   Vercel: Next.js frontend.
-   Render: persistent Node.js backend with WebSocket support. Configure
    health route and correct WebSocket URL.
-   Supabase: managed PostgreSQL.
-   Configure CORS for the deployed Vercel origin.
-   Use `wss://` in production and `ws://localhost` in local
    development.
-   Render free instances may sleep; deploy early and warm/test the
    service before the showcase. If budget allows, use a non-sleeping
    paid instance.
-   Keep Deepgram, Gemini, and Supabase service-role credentials only on
    the backend.
-   Frontend may contain only public API URLs and publishable Supabase
    credentials if actually needed.

### End-to-end acceptance tests

1.  Microphone-only capture works in Chrome and Edge.
2.  Tab-only capture works with Google Meet tab audio enabled in Chrome
    and Edge.
3.  Combined capture contains remote tab audio and local microphone
    audio.
4.  Missing tab audio is detected with a useful message.
5.  Permission denial/cancellation is handled without crashing.
6.  Live interim transcript appears; final transcript replaces
    provisional text.
7.  Final transcript includes speaker IDs and start/end timestamps.
8.  Stop flushes the last utterance; final sentence is not lost.
9.  Final transcript survives page refresh.
10. LLM returns valid summary, decisions, and action items.
11. LLM failure does not delete transcript; retry is possible.
12. Share URL opens in an incognito/second browser and is read-only.
13. Unrelated/invalid share tokens return 404.
14. A 10-minute test recording does not crash or exhaust memory.
15. Deployed WebSocket remains connected during a real recording.
16. Verify end-to-end transcript latency; target under two seconds under
    normal network conditions. Measure rather than assume.

### Six-hour execution priorities

-   First 20 minutes: create repo, agree contracts, create
    provider/database accounts, deploy skeletons.
-   By 90 minutes: prove browser audio → backend → Deepgram → live
    transcript.
-   By 150 minutes: persist final transcript.
-   By 210 minutes: generate structured notes.
-   By 270 minutes: shareable read-only link works.
-   Final 90 minutes: integration, Chrome/Edge tests, deployment
    hardening, demo rehearsal.

If behind schedule, prioritize tab capture, microphone capture, live
transcription, transcript persistence, notes, and share link. Cut
combined audio polish, renaming speakers, advanced reconnect, and all
stretch features before cutting a must-ship requirement.

## Your exact responsibilities

### 1. Supabase setup and schema

Create a Supabase project and PostgreSQL schema. Use SQL migrations or a
versioned `schema.sql` committed to the repository.

Recommended tables:

``` sql
create table meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Untitled meeting',
  status text not null default 'created',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds numeric,
  share_token text unique,
  notes_json jsonb
);

create table speakers (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer not null,
  display_name text not null,
  unique (meeting_id, speaker_id)
);

create table transcript_segments (
  id uuid primary key,
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer,
  text text not null,
  start_time numeric not null,
  end_time numeric not null,
  created_at timestamptz not null default now()
);
```

Notes: - `transcript_segments.id` is the stable server-generated segment
UUID from Developer 2. - `share_token` must be generated with a
cryptographically secure random generator, not `Math.random()`. - Add
indexes on `transcript_segments(meeting_id, start_time)` and
`meetings(share_token)`. - For hackathon speed, storing notes in
`meetings.notes_json` is acceptable; a separate notes table is
optional. - Keep status values consistent with `MeetingStatus`. - Add
basic RLS policies if using Supabase client from any browser context.
Preferred MVP architecture: service-role database access only from
backend; never expose service-role key to frontend. - No raw audio
storage is required.

### 2. Implement persistence service functions

Own `backend/src/database/` and export:

``` ts
createMeeting(input: { title?: string }): Promise<{ meetingId: string; title: string }>;

setMeetingStatus(
  meetingId: string,
  status: MeetingStatus
): Promise<void>;

saveFinalTranscriptSegment(
  segment: TranscriptSegment
): Promise<void>; // idempotent

saveSpeaker(
  meetingId: string,
  speaker: Speaker
): Promise<void>;

getFinalTranscript(
  meetingId: string
): Promise<{ segments: TranscriptSegment[]; speakers: Speaker[] }>;
```

Requirements: - Use Supabase server-side client. - Validate meeting IDs
and required fields. - Use upsert or conflict-safe insert for
idempotency. - Sort retrieved transcript by `startTime`. - Do not save
interim transcript events. - Create default speaker labels when first
encountered. - Handle null/unknown speaker IDs.

### 3. Gemini notes generation

Own `backend/src/ai/`. Implement:

``` ts
generateAndSaveNotes(
  meetingId: string
): Promise<{ notes: MeetingNotes; shareUrl: string }>;
```

Workflow: 1. Retrieve finalized transcript from database. 2. Build a
compact, chronological transcript with speaker labels and timestamps. 3.
Call Gemini from the backend only. 4. Request strict JSON matching
`MeetingNotes`. 5. Validate response using Zod or equivalent. 6. If
invalid, attempt one repair/retry if time allows. 7. Persist notes JSON.
8. Generate or reuse a secure share token. 9. Return notes and share
URL.

Suggested prompt rules: - Summarize only information present in
transcript. - Separate confirmed decisions from proposals and
conditional statements. - Never invent assignees or deadlines. - Use
null when an owner/deadline is not explicit. - Preserve uncertainty. -
Include timestamp references for decisions and action items when
possible. - If no decisions/action items exist, return empty arrays. -
Do not treat casual conversation as a commitment.

Use the agreed schema:

``` ts
interface MeetingNotes {
  summary: string;
  decisions: {
    text: string;
    timestamp: number | null;
    status: "confirmed" | "proposed" | "conditional" | "unclear";
  }[];
  actionItems: {
    task: string;
    assignee: string | null;
    deadline: string | null;
    timestamp: number | null;
  }[];
}
```

For long transcripts: - The hackathon demo should use short meetings
(approximately 2--10 minutes). - If transcript exceeds the model context
or request size, chunk by chronological segments and summarize chunks,
then consolidate. Only implement this if needed. - Never silently
truncate a transcript.

### 4. Sharing and REST routes

Own `backend/src/sharing/` and `backend/src/routes/`.

Implement: - `GET /api/share/:token` - `GET /api/meetings/:meetingId` -
`GET /api/meetings/:meetingId/transcript` -
`GET /api/meetings/:meetingId/notes` - `POST /api/meetings` (coordinate
with Developer 2 so only one route owner exists)

Important ownership decision: - Developer 3 owns REST routes and
database functions. - Developer 2 owns WebSocket and calls
`createMeeting()` / lifecycle functions from Developer 3. - If the team
prefers Developer 2 to own `POST /api/meetings`, agree before
implementation and do not duplicate the endpoint.

Public share endpoint: - Validate token format. - Query only the meeting
matching the token. - Return only public fields: title, createdAt,
duration, segments, speakers, notes. - Return 404 for invalid tokens. -
Never expose internal IDs/metadata beyond what the public page needs,
service-role keys, or raw audio. - Public share is read-only. - Anyone
with the link can access it; UI should communicate that.

### 5. Database and AI failure handling

-   Transcript persistence must happen incrementally while recording.
-   If Gemini fails, retain transcript and set status `summary_failed`.
-   Expose retry path if time permits.
-   Do not mark a meeting `completed` until notes are saved and share
    URL exists.
-   If notes generation fails, transcript endpoint and share fallback
    should still work. If possible, allow share page to show transcript
    with a "Notes unavailable" message.
-   Use bounded retries; avoid repeated expensive LLM calls.
-   Log errors without exposing secrets.

### 6. Independent development strategy

Do not wait for Developer 2: - Use a hardcoded sample transcript to test
database inserts and retrieval. - Test Gemini prompt/schema with a
sample conversation. - Build the public share payload and route. -
Provide mock implementations of the exported service functions if the
database is not ready. Do not wait for Developer 1: - Test endpoints
with curl/Postman. - Return predictable JSON payloads matching the
contract. - Provide a sample public share token for local frontend
integration.

## Your key caveats

-   Never put Gemini or Supabase service-role credentials in frontend
    code.
-   `Math.random()` is not suitable for share tokens.
-   Public share links are bearer links: anyone who has the URL can read
    the content.
-   LLM output may be malformed or invent facts; validate and constrain
    it.
-   Transcript text may contain sensitive information; avoid logging
    full transcripts unnecessarily.
-   Speaker IDs are provider labels, not participant identities.
-   A meeting may have no action items or no confirmed decisions; empty
    arrays are valid.
-   Preserve transcript if LLM generation fails.
-   Don't silently truncate long transcripts.
-   Ensure database writes are idempotent to prevent duplicate segments
    after retries.
-   Supabase network/API errors must not make the WebSocket audio loop
    block for a long time.

## Your acceptance tests

-   [ ] Supabase schema is created and versioned.
-   [ ] Create meeting returns UUID and title.
-   [ ] Status updates work.
-   [ ] Final transcript segments persist incrementally.
-   [ ] Duplicate segment insert does not create duplicate rows.
-   [ ] Transcript retrieval returns chronological order.
-   [ ] Speakers are stored with default labels.
-   [ ] Gemini returns valid structured MeetingNotes.
-   [ ] Decisions distinguish confirmed/proposed/conditional/unclear.
-   [ ] Unknown assignee/deadline remains null.
-   [ ] Notes persist and can be retrieved.
-   [ ] Share token is cryptographically random and unique.
-   [ ] Public share endpoint returns only intended fields.
-   [ ] Invalid token returns 404.
-   [ ] Shared page can show notes and transcript without login.
-   [ ] Gemini failure preserves transcript and marks summary_failed.
-   [ ] Backend service functions match the shared signatures.

## First tasks

1.  Create Supabase project and schema.
2.  Implement database client and repository functions.
3.  Seed a sample meeting/transcript and verify retrieval.
4.  Implement Gemini summarization with strict JSON validation.
5.  Implement share token generation and public endpoint.
6.  Expose service functions for Developer 2.
7.  Test all endpoints independently.
8.  Integrate with Developer 2's finalization workflow.
