-- Vinxa Web - Initial Supabase PostgreSQL Schema Migration (v001)
-- Owned by Developer 3 (Database, AI Meeting Notes, Sharing, Persistence)
-- Run via Supabase SQL Editor or migration runner with service-role / postgres privileges.

create extension if not exists pgcrypto;

-- Schema versioning table
create table if not exists schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);

-- Core meetings table
create table if not exists meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Untitled meeting',
  status text not null default 'created'
    check (status in (
      'created',
      'recording',
      'finalizing',
      'transcript_ready',
      'generating_notes',
      'completed',
      'summary_failed',
      'error'
    )),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds numeric check (duration_seconds is null or duration_seconds >= 0),
  share_token text unique,
  share_revoked_at timestamptz,
  notes_json jsonb
);

-- Speakers per meeting
create table if not exists speakers (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer not null check (speaker_id >= 0),
  display_name text not null,
  unique (meeting_id, speaker_id)
);

-- Finalized transcript segments (interim segments are never persisted)
create table if not exists transcript_segments (
  id uuid primary key,
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer check (speaker_id is null or speaker_id >= 0),
  text text not null,
  start_time numeric not null check (start_time >= 0),
  end_time numeric not null check (end_time >= start_time),
  created_at timestamptz not null default now()
);

-- Indexes for chronological transcript retrieval and share-token lookup
create index if not exists idx_transcript_segments_meeting_start
  on transcript_segments(meeting_id, start_time);

create index if not exists idx_meetings_share_token
  on meetings(share_token)
  where share_token is not null;

create index if not exists idx_speakers_meeting_speaker
  on speakers(meeting_id, speaker_id);

-- Row Level Security:
-- Backend accesses Supabase exclusively via SUPABASE_SERVICE_ROLE_KEY (which bypasses RLS).
-- Enabling RLS with no permissive anon/authenticated policies blocks direct browser access.
alter table meetings enable row level security;
alter table speakers enable row level security;
alter table transcript_segments enable row level security;
alter table schema_migrations enable row level security;

insert into schema_migrations (version, description)
values ('001_initial_schema', 'Initial meetings, speakers, transcript_segments tables, indexes, and RLS')
on conflict (version) do nothing;
