# Developer 1 --- Frontend, Browser Audio Capture, and Transcript UI

You own the entire frontend and browser-side audio pipeline. Your goal
is to deliver a usable Next.js app that captures microphone/tab audio,
streams it to the backend, renders live transcript events, and displays
completed/shared notes.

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

### 1. Frontend setup

-   Create the Next.js + TypeScript app under `frontend/`.
-   Use the agreed package manager and commit the lockfile.
-   Create a clean, demo-friendly interface with:
    -   Dashboard / create meeting.
    -   Recording screen.
    -   Source selection: Microphone, Browser tab, Combined.
    -   Clear recording state and elapsed timer.
    -   Live transcript with speaker labels and timestamps.
    -   Completed notes screen.
    -   Read-only `/share/[token]` page.
-   Keep UI simple. Functionality and clarity matter more than
    animations.

### 2. Audio capture module

Implement a reusable hook/service, preferably: - `useAudioCapture.ts` -
`audioCapture.ts` - `audioMixer.ts`

Required functions (you may refine internally):

``` ts
type CaptureMode = "microphone" | "tab" | "combined";

interface CaptureResult {
  stream: MediaStream;
  mimeType: string;
  stop: () => void;
}

async function startCapture(mode: CaptureMode): Promise<CaptureResult>;
```

Microphone:

``` ts
navigator.mediaDevices.getUserMedia({
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  }
});
```

Tab:

``` ts
navigator.mediaDevices.getDisplayMedia({
  video: true,
  audio: true
});
```

-   Verify `getAudioTracks().length > 0`.
-   If no audio track exists, stop the returned display tracks and show
    a useful message explaining that the user must choose a browser tab
    and enable Share tab audio.
-   Listen for `ended` on audio/video tracks. If the user stops sharing
    or closes the source tab, update recording state and notify backend
    appropriately.
-   Do not transmit the captured video track.

Combined: - Capture microphone and tab independently. - Mix audio using
`AudioContext`, `createMediaStreamSource()` and
`createMediaStreamDestination()`. - Connect each source exactly once. -
Return the destination stream for recording/streaming. - Stop all
original tracks, destination tracks, and close AudioContext on
teardown. - Recommend headphones in the UI to reduce echo and duplicate
audio. - If combined mode is too risky initially, finish mic and tab
independently first; do not let combined mode block must-ship.

### 3. Audio encoding and streaming

-   Check MIME support with `MediaRecorder.isTypeSupported()`.
-   Select a format confirmed to work with Developer 2's Deepgram
    configuration.
-   Create MediaRecorder with a small timeslice (for example 200--300
    ms), but validate actual chunk behavior and latency.
-   Send each non-empty `Blob` as a binary WebSocket frame.
-   Do not Base64 encode.
-   Do not send chunks until server acknowledges
    `recording.status: recording`.
-   Keep a bounded queue while connecting; if queue grows too large,
    fail visibly rather than silently consuming memory.
-   Send `audio.start` JSON before binary chunks, with actual
    `recorder.mimeType`, sourceMode, and meetingId.
-   On stop, stop MediaRecorder and send its final `dataavailable` chunk
    before sending `audio.stop`. Ensure ordering is preserved.
-   Do not close the WebSocket immediately after `audio.stop`; wait for
    `meeting.completed`, `meeting.summary_failed`, or a terminal error.

### 4. WebSocket client

Implement `useMeetingSocket.ts` or equivalent. - Connect to
`NEXT_PUBLIC_WS_URL` + `/ws`. - Handle JSON server events and binary
protocol. - Send `audio.start`, binary chunks, `audio.stop` exactly as
specified. - Handle `recording.status`, `transcript.interim`,
`transcript.final`, `meeting.transcript_ready`,
`meeting.notes_generating`, `meeting.completed`,
`meeting.summary_failed`, and `meeting.error`. - Show connection state
and clear error messages. - Do not assume WebSocket `open` means
Deepgram is ready; wait for `recording.status` with `recording`. - Keep
interim transcript separate from finalized segments. Replace interim
display when final arrives; do not append both as permanent lines. -
Deduplicate final segments by `segment.id`.

### 5. REST integration

-   Create meeting with `POST /api/meetings`.
-   Fetch meeting/transcript/notes using the agreed endpoints.
-   Build shared page at `/share/[token]` using `GET /api/share/:token`.
-   Public page must be read-only.
-   Do not expose secret keys or query Supabase directly with
    service-role credentials.

### 6. Your independent development strategy

You must not wait for Developer 2 or 3: - Build audio capture and verify
it locally with a simple audio meter or local recording. - Build
transcript UI using mock `TranscriptSegment` events. - Build notes/share
UI using mock `MeetingNotes`. - Implement WebSocket client against the
frozen contract. - Use environment variables for backend URLs.

## Your key caveats

-   `getDisplayMedia()` must be called from a user gesture and requires
    HTTPS or localhost.
-   User must select a tab and enable audio. A video track does not
    guarantee an audio track.
-   The shared tab's audio does not include the local microphone
    automatically.
-   MediaRecorder formats vary across Chrome/Edge versions. Report the
    actual MIME type.
-   Do not assume Deepgram accepts any browser-generated MIME type;
    coordinate with Developer 2.
-   MediaRecorder's final chunk arrives asynchronously. Send it before
    `audio.stop`.
-   Track `ended` events; user can stop sharing outside Vinxa.
-   Combined audio can contain echo/duplicate speech. Headphones are
    recommended.
-   Browser tab backgrounding should not stop backend transcription, but
    the frontend must maintain the WebSocket.
-   Never silently discard chunks or hide a disconnected state.

## Your acceptance tests

-   [ ] Mic-only capture works in desktop Chrome.
-   [ ] Mic-only capture works in desktop Edge.
-   [ ] Tab-only capture captures Google Meet audio in Chrome.
-   [ ] Tab-only capture captures Google Meet audio in Edge.
-   [ ] Missing tab audio is detected and explained.
-   [ ] Permission denial/cancel is handled.
-   [ ] Combined mode mixes both sources if implemented.
-   [ ] Actual MIME type is sent in `audio.start`.
-   [ ] Audio chunks are sent as binary frames.
-   [ ] Final MediaRecorder chunk is sent before `audio.stop`.
-   [ ] Interim text is replaced by final text.
-   [ ] Final transcript lines show speaker and timestamps.
-   [ ] Share page is read-only and works in incognito.
-   [ ] UI handles provider/backend errors without crashing.

## First tasks

1.  Create frontend scaffold and routes.
2.  Create audio capture hook for microphone and tab.
3.  Verify tab audio with a real Google Meet session.
4.  Coordinate MIME type with Developer 2.
5.  Implement binary WebSocket client.
6.  Build transcript UI with mock events while backend is being built.
7.  Integrate and test full flow.
