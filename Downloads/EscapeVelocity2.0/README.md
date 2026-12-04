# VOXORA — AI-Powered Meeting Companion & Meeting Intelligence Platform

> **Every Meeting. Understood. Remembered. Actionable.**

VOXORA works alongside existing meeting platforms (Google Meet, Zoom Web, Microsoft Teams) — without hosting video calls or sending bots into meetings — via a **Manifest V3 Chrome Extension** + **Next.js Web Dashboard** backed by Node.js, Express, WebSockets, Deepgram, Supabase PostgreSQL, and Google Gemini.

---

## Repository Layout

```text
EscapeVelocity2.0/
  frontend/                     # Next.js 16 + React 19 + TypeScript Web Dashboard
    src/app/                    # /, /meetings, /meetings/[meetingId] (9-tab workspace),
                                # /tasks, /decisions, /memory, /briefs, /extension,
                                # /login, /register, /settings, /share/[token], /audio-test
  extension/                    # Chrome Extension Manifest V3 (Shadow DOM widget + Offscreen capture)
    src/                        # content/, background/, offscreen/, popup/, recording/, services/, storage/
    dist/                       # Built MV3 bundle loadable at chrome://extensions
  backend/                      # Integrated Express + ws + Deepgram + Supabase + Gemini API
    src/
      websocket/                # /ws WebSocket server (audio.start, pause, resume, stop, live AI events)
      transcription/            # Deepgram streaming adapter, per-session language & auto-detect
      meetings/                 # Recording lifecycle coordinator & SupabaseMeetingService
      database/                 # Supabase client, forward SQL migrations (001, 002, 003) & repositories
      ai/                       # Gemini structured notes generation & Ask-Your-Meeting Q&A with citations
      tasks/                    # Real-time action detection + Smart Task Manager & 5-status Decision Tracker
      email/                    # Tone-configurable follow-up email drafts (.txt export)
      exports/                  # Sanitized PDF, TXT, CSV, ICS & QR PNG exports (pdfkit, qrcode)
      translation/              # Live & post-meeting segment translation (original transcript preserved)
      memory/                   # Multi-meeting semantic memory search & pre-meeting brief builder
      auth/                     # Accounts, anonymous 14-day Quick Mode, claim flow, preferences
      sharing/                  # Crypto share-token generation, revocation & public payload sanitizer
      routes/                   # REST endpoints (/api/meetings/*, /api/tasks/*, /api/decisions/*, etc.)
  shared/
    contracts/                  # Canonical TypeScript contracts (meeting, transcript, notes, websocket-events, voxora)
  docs/                         # Specifications, setup guides & VOXORA_COMPLETION_REPORT.md
```

---

## Environment Configuration

### Backend (`backend/.env` from `backend/.env.example`)
- `PORT=4000`
- `HOST=0.0.0.0`
- `CORS_ORIGINS=http://localhost:3000` (chrome-extension:// origins supported automatically)
- `PUBLIC_APP_URL=http://localhost:3000`
- `DEEPGRAM_API_KEY` (required for live transcription)
- `DEEPGRAM_MODEL=nova-2`
- `DEEPGRAM_LANGUAGE=en`
- `SUPABASE_URL` (required for live PostgreSQL persistence)
- `SUPABASE_SERVICE_ROLE_KEY` (backend-only; **never** expose to frontend or extension)
- `GEMINI_API_KEY` (required for live AI notes, Ask AI, email, translation, memory & briefs)
- `GEMINI_MODEL=gemini-2.5-flash`

### Frontend (`frontend/.env.local` from `frontend/.env.example`)
- `NEXT_PUBLIC_API_URL=http://localhost:4000`
- `NEXT_PUBLIC_WS_URL=ws://localhost:4000`

---

## Database Setup (Supabase PostgreSQL)

Execute the forward migrations in order inside the Supabase **SQL Editor**:
1. `backend/src/database/migrations/001_initial_schema.sql`
2. `backend/src/database/migrations/002_voxora_core.sql`
3. `backend/src/database/migrations/003_voxora_intelligence.sql`

*(Canonical combined reference schema: `backend/src/database/schema.sql`)*

---

## Commands

```bash
# Install dependencies
npm --prefix backend install
npm --prefix frontend install
npm --prefix extension install

# Run unified backend (REST + /health + /ws on port 4000)
npm run dev:backend

# Run Next.js frontend (port 3000)
npm run dev:frontend

# Typecheck backend + frontend + extension
npm run typecheck

# Lint frontend
npm run lint:frontend

# Production builds (backend + frontend + extension bundle -> extension/dist/)
npm run build

# Run automated backend & extension tests (uses deterministic mocks)
npm test

# Full-stack browser E2E against Chrome + Edge (uses InMemorySupabaseMock + mock Deepgram/Gemini)
npx --prefix backend tsx backend/scripts/verify-fullstack-e2e.ts

# Live Supabase + Gemini smoke test (requires real backend/.env credentials + migrations)
npm --prefix backend run smoke:live
```

---

## Loading the Chrome Extension

1. Run `npm run build:extension` (generates `extension/dist/`).
2. Open `chrome://extensions` in Google Chrome or Microsoft Edge.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `extension/dist/`.
5. Open a Google Meet, Zoom Web, or Microsoft Teams tab — VOXORA's draggable Shadow DOM widget will appear with consent confirmation, Tab/Mic/Combined capture, pause/resume, and one-click stop & dashboard handoff.
