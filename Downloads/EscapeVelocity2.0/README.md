# Vinxa Web — Browser-Based Meeting Companion

Vinxa records microphone audio, shared browser-tab audio (e.g. Google Meet), or both mixed together in the browser, streams binary audio over WebSockets to Deepgram for real-time diarized transcription, persists finalized segments in Supabase PostgreSQL, generates structured notes via Google Gemini, and exposes read-only shareable meeting links.

---

## Repository Layout

```text
EscapeVelocity2.0/
  frontend/                     # Next.js 16 + React 19 + TypeScript (Developer 1)
  backend/                      # Integrated Express + ws + Deepgram + Supabase + Gemini (Dev 2 + Dev 3)
    src/
      websocket/                # /ws WebSocket server & message validation
      transcription/            # Deepgram streaming adapter & event normalizer
      meetings/                 # Recording lifecycle coordinator & SupabaseMeetingService
      database/                 # Supabase client, SQL schema/migrations & repositories
      ai/                       # Gemini structured MeetingNotes generation & repair
      sharing/                  # Crypto share-token generation & public payload sanitizer
      routes/                   # REST endpoints (/api/meetings/*, /api/share/:token)
      config/                   # Environment configuration
      app.ts                    # Express app (/health, CORS, /api)
      server.ts                 # Unified HTTP + WebSocket entrypoint (0.0.0.0:PORT)
    tests/                      # Vitest + Supertest + Node test suites
  shared/
    contracts/                  # Canonical TypeScript contracts
  docs/                         # Specifications, setup guides, and completion reports
  developer 2/                  # Original Developer 2 submission (preserved)
```

---

## Environment Configuration

### Backend (`backend/.env` from `backend/.env.example`)
- `PORT=4000`
- `HOST=0.0.0.0`
- `CORS_ORIGINS=http://localhost:3000` (comma-separated frontend origins; never `*` with credentials)
- `PUBLIC_APP_URL=http://localhost:3000` (frontend origin used in generated `shareUrl`s)
- `DEEPGRAM_API_KEY` (required for live transcription)
- `DEEPGRAM_MODEL=nova-2`
- `DEEPGRAM_LANGUAGE=en`
- `SUPABASE_URL` (required for live PostgreSQL persistence)
- `SUPABASE_SERVICE_ROLE_KEY` (backend-only; **never** expose to frontend)
- `GEMINI_API_KEY` (required for live AI notes generation)
- `GEMINI_MODEL=gemini-2.5-flash`

### Frontend (`frontend/.env.local` from `frontend/.env.example`)
- `NEXT_PUBLIC_API_URL=http://localhost:4000`
- `NEXT_PUBLIC_WS_URL=ws://localhost:4000`

---

## Database Setup (Supabase PostgreSQL)

1. Open your Supabase project's **SQL Editor**.
2. Execute `backend/src/database/migrations/001_initial_schema.sql`.
3. Confirm `schema_migrations` contains `001_initial_schema` and tables `meetings`, `speakers`, and `transcript_segments` exist with RLS enabled.

---

## Commands

All subprojects use `npm`.

```bash
# Install dependencies
npm --prefix backend install
npm --prefix frontend install

# Run unified backend (REST + /health + /ws on port 4000)
npm run dev:backend

# Run Next.js frontend (port 3000)
npm run dev:frontend

# Typecheck both projects
npm run typecheck

# Lint frontend
npm run lint:frontend

# Production builds
npm run build

# Run backend Vitest + Realtime tests (uses deterministic mocks)
npm test

# Live Supabase + Gemini smoke test (requires backend/.env credentials)
npm --prefix backend run smoke:live
```

---

## Demo Runbook

1. Start the integrated backend (`npm run dev:backend`) and frontend (`npm run dev:frontend`).
2. Verify backend health at `http://localhost:4000/health`.
3. Open `http://localhost:3000` in desktop Chrome or Edge.
4. Enter a meeting title, choose **Browser Tab**, **Microphone**, or **Combined (Tab + Mic)**, and click **Create Meeting (Backend)**.
5. Check the participant consent box and click **Start Recording**.
   - For **Browser Tab** or **Combined**: select a specific browser tab in the picker and toggle **Share tab audio** ON.
6. Confirm the status reaches `recording` and speak or play audio in the shared tab. Watch provisional interim lines appear and get replaced by finalized diarized lines with timestamps.
7. Click **Stop & Generate Notes**. Confirm the UI enters `finalizing` -> `transcript_ready` -> `generating_notes` -> `completed` without dropping the final sentence.
8. Inspect the generated **Summary**, **Decisions** (`confirmed` / `proposed` / `conditional` / `unclear`), and **Action Items** (`assignee`/`deadline` remain `null` if unspecified).
9. Copy the **Shareable Read-Only Notes URL** and open it in an incognito window (`/share/<token>`). Verify it loads read-only notes and transcript without login, and verify invalid tokens return `404`.
