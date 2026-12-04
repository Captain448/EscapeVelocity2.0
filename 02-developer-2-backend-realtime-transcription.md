# Developer 2 --- Backend, WebSockets, Deepgram Streaming, and Finalization

You own the real-time backend pipeline. Your goal is to accept audio
from the browser, stream it to Deepgram, normalize transcript events,
emit them to the browser, and reliably finalize the transcript when
recording stops.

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

### 1. Backend setup

-   Create Node.js + TypeScript + Express app under `backend/`.
-   Use `ws` for WebSocket handling.
-   Add `/health` HTTP endpoint for Render health checks.
-   Configure CORS for local frontend and deployed Vercel origin.
-   Keep provider credentials on the backend only.
-   Use a persistent Render web service, not a serverless function.

### 2. WebSocket server

Endpoint: `/ws`.

Implement the frozen protocol: 1. Accept WebSocket. 2. Expect JSON
`audio.start`. 3. Validate required fields and meeting status. 4. Open
Deepgram live connection. 5. Wait until Deepgram is ready. 6. Send
`recording.status` = `recording`. 7. Receive binary audio frames and
forward to Deepgram. 8. Receive provider events and emit normalized JSON
events. 9. On `audio.stop`, stop accepting audio and finalize cleanly.

Reject: - Binary frames before `audio.start`. - A second `audio.start`
on an active socket. - Audio for an unknown/non-recording meeting. -
Malformed JSON or unexpected message types.

Use one recording session per WebSocket connection for the MVP.

### 3. Deepgram integration

Create `transcription/deepgram.service.ts`. - Use Deepgram's
streaming/live API. - Enable interim results. - Enable diarization with
the chosen model/configuration. - Configure encoding/sample rate only
when appropriate for the actual audio bytes. - Coordinate with Developer
1 on the exact MediaRecorder MIME type. - Do not claim a format based on
a MIME string if the bytes are different. - Handle provider open,
transcript, error, close, and utterance/finalization events. - Normalize
provider output into `TranscriptSegment`. - Generate stable server-side
UUIDs for final segments. - Convert provider timestamps into seconds
relative to meeting start. - Preserve speaker ID as number or null. -
Emit interim events as `transcript.interim`; final events as
`transcript.final`.

Important: Provider event formats differ. Inspect actual SDK event
payloads and write a small adapter. Do not let provider-specific fields
leak into frontend contracts.

### 4. Event handling and transcript reconciliation

-   Interim results are provisional. Never persist them.
-   Final results must be emitted and persisted.
-   Ensure final segments are not duplicated.
-   Maintain per-meeting ordering.
-   If provider emits final words in multiple event types, decide which
    event marks a persistable segment and document it.
-   Do not treat a generic silence/utterance-end event as proof that the
    entire recording is complete.
-   Avoid sending a final segment twice if the provider repeats an
    event.
-   Save final segments incrementally by calling Developer 3's
    `saveFinalTranscriptSegment()`.

### 5. Recording lifecycle and finalization

Use the shared status sequence:
`created → recording → finalizing → transcript_ready → generating_notes → completed`
or `summary_failed` / `error`.

On `audio.stop`: 1. Mark meeting `finalizing`. 2. Stop accepting new
audio. 3. Ensure browser has sent its final MediaRecorder chunk before
stop (frontend responsibility). 4. Send provider's documented
finalize/close signal in the correct order. 5. Wait for remaining final
transcript events and provider completion/close acknowledgement, with a
bounded timeout. 6. Persist any remaining final segments. 7. Retrieve
the final transcript using Developer 3's `getFinalTranscript()`. 8. Mark
`transcript_ready`. 9. Invoke `generateAndSaveNotes(meetingId)`. 10.
Emit `meeting.completed` with `shareUrl` and `notes`, or
`meeting.summary_failed` while preserving transcript. 11. Close provider
and browser resources.

Do not immediately close the upstream Deepgram connection when the user
clicks Stop. That can lose the final utterance.

Implement a bounded finalization timeout. If provider never completes,
preserve all already persisted transcript segments, report a useful
error/status, and do not hang forever.

### 6. Backend service integration with Developer 3

Import Developer 3's agreed functions:

``` ts
createMeeting(input)
setMeetingStatus(meetingId, status)
saveFinalTranscriptSegment(segment)
saveSpeaker(meetingId, speaker)
getFinalTranscript(meetingId)
generateAndSaveNotes(meetingId)
```

Agree on import paths early. Do not duplicate database schema or Gemini
code.

For the first integration, Developer 3 can provide mocked
implementations; later swap in Supabase-backed functions without
changing WebSocket event contracts.

### 7. Latency and reliability

-   Keep audio chunks flowing without accumulating an unbounded queue.
-   Use binary frames, not Base64.
-   Avoid synchronous heavy work in the audio event loop.
-   Keep transcript persistence asynchronous but ordered/idempotent.
-   Add basic heartbeat/ping-pong or connection health handling.
-   Log meeting ID, provider state, chunk count, transcript event count,
    and errors; never log API keys or full sensitive transcripts
    unnecessarily.
-   Add a simple maximum recording duration for demo safety if useful.
-   Measure end-to-end latency using client capture time metadata only
    if the team adds it to the protocol; otherwise measure provider
    event and render timing separately. Do not invent latency numbers.

### 8. Independent development strategy

Do not wait for Developer 1: - Create a small Node test client or script
that streams a known supported audio sample. - Validate Deepgram
connection and transcript event normalization. - Test interim and final
event behavior. - Test stop/finalization with a final sentence. Do not
wait for Developer 3: - Use mocked meeting/database service functions
matching the agreed signatures. - Persist to an in-memory array during
initial development if needed. - Replace mocks with Developer 3's
implementation during integration.

## Your key caveats

-   Deepgram live API's accepted audio formats depend on
    encoding/configuration. Verify with actual browser-produced bytes.
-   MediaRecorder chunks are encoded media chunks, not necessarily raw
    PCM frames.
-   If Deepgram configuration requires raw PCM, coordinate a Web
    Audio/AudioWorklet PCM path with Developer 1.
-   Interim speaker IDs/text can change. Frontend must treat them as
    provisional.
-   Provider timestamps may be relative to stream start; confirm units
    and convert to seconds.
-   Do not assume closing a WebSocket flushes the speech provider.
-   Do not summarize until all final transcript events are persisted.
-   A WebSocket disconnect is not equivalent to a clean user stop.
    Preserve data and mark interruption.
-   Avoid unbounded audio buffers and unbounded finalization waits.

## Your acceptance tests

-   [ ] `/health` works locally and on Render.
-   [ ] WebSocket accepts `audio.start`.
-   [ ] Backend reports recording only after Deepgram is ready.
-   [ ] Binary audio frames reach Deepgram.
-   [ ] Interim transcript events reach browser.
-   [ ] Final transcript events include stable ID, speaker ID, start/end
    time.
-   [ ] Interim events are not persisted.
-   [ ] Final events are persisted incrementally and idempotently.
-   [ ] Stop flushes final audio and waits for final transcript.
-   [ ] Last sentence is present after finalization.
-   [ ] LLM failure does not erase transcript.
-   [ ] Disconnects and provider errors produce useful statuses.
-   [ ] Deployed Render WebSocket works for a real recording.
-   [ ] Under-two-second latency target is measured in realistic
    conditions.

## First tasks

1.  Scaffold Express + TypeScript + `ws`.
2.  Add `/health` and `/ws`.
3.  Connect to Deepgram with interim results and diarization.
4.  Stream a known test audio sample from a test client.
5.  Normalize events to the shared contract.
6.  Implement audio.start/binary/audio.stop.
7.  Implement safe finalization.
8.  Integrate Developer 3 service functions.
9.  Deploy Render service early and test over WSS.
