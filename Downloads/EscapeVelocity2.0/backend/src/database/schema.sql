-- Canonical Versioned Schema for VOXORA (matches migrations/001_initial_schema.sql + 002_voxora_core.sql + 003_voxora_intelligence.sql)
-- Version: 003_voxora_intelligence

create extension if not exists pgcrypto;

create table if not exists schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);

-- User profiles (linked to Supabase Auth or standalone backend user record)
create table if not exists profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  email text unique,
  full_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Workspaces for multi-meeting memory & team scoping
create table if not exists workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Personal Workspace',
  owner_id uuid references profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

-- Anonymous quick-mode sessions (cryptographic bearer token hash + expiration)
create table if not exists user_sessions (
  id uuid primary key default gen_random_uuid(),
  session_token_hash text not null unique,
  user_id uuid references profiles(id) on delete set null,
  claimed_at timestamptz,
  expires_at timestamptz not null,
  retention_days integer not null default 14 check (retention_days > 0),
  created_at timestamptz not null default now()
);

-- User preferences (default language, translation target, theme, retention)
create table if not exists user_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references profiles(id) on delete cascade,
  anonymous_session_id uuid unique references user_sessions(id) on delete cascade,
  default_language text not null default 'en',
  translation_enabled boolean not null default false,
  translation_target_language text,
  theme text not null default 'system' check (theme in ('light', 'dark', 'system')),
  retention_days integer not null default 90 check (retention_days > 0),
  updated_at timestamptz not null default now()
);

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
  platform text not null default 'browser_tab',
  source_mode text not null default 'tab',
  language text not null default 'en',
  translation_target_language text,
  user_id uuid references profiles(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds numeric check (duration_seconds is null or duration_seconds >= 0),
  share_token text unique,
  share_revoked_at timestamptz,
  notes_json jsonb,
  deleted_at timestamptz
);

create table if not exists speakers (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer not null check (speaker_id >= 0),
  display_name text not null,
  unique (meeting_id, speaker_id)
);

create table if not exists transcript_segments (
  id uuid primary key,
  meeting_id uuid not null references meetings(id) on delete cascade,
  speaker_id integer check (speaker_id is null or speaker_id >= 0),
  text text not null,
  start_time numeric not null check (start_time >= 0),
  end_time numeric not null check (end_time >= start_time),
  created_at timestamptz not null default now()
);

create table if not exists share_links (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  token text not null unique,
  created_by uuid references profiles(id) on delete set null,
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists meeting_tasks (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  user_id uuid references profiles(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  title text not null,
  assignee text,
  deadline text,
  due_date timestamptz,
  status text not null default 'pending' check (status in ('pending', 'in_progress', 'completed', 'dismissed')),
  is_confirmed boolean not null default true,
  confidence numeric check (confidence is null or (confidence >= 0 and confidence <= 1)),
  source_segment_id uuid references transcript_segments(id) on delete set null,
  timestamp_seconds numeric,
  dedup_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (meeting_id, dedup_key)
);

create table if not exists meeting_decisions (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  user_id uuid references profiles(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  text text not null,
  context text,
  status text not null default 'proposed' check (status in ('proposed', 'confirmed', 'conditional', 'pending', 'rejected')),
  timestamp_seconds numeric,
  history_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists meeting_translations (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  segment_id uuid not null references transcript_segments(id) on delete cascade,
  source_language text not null default 'en',
  target_language text not null,
  translated_text text not null,
  created_at timestamptz not null default now(),
  unique (segment_id, target_language)
);

create table if not exists meeting_chat_messages (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  user_id uuid references profiles(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  citations_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists meeting_embeddings (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  user_id uuid references profiles(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  segment_id uuid references transcript_segments(id) on delete cascade,
  content text not null,
  speaker_label text,
  start_time numeric,
  embedding_json jsonb,
  keywords text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists meeting_emails (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  tone text not null default 'professional' check (tone in ('professional', 'concise', 'friendly', 'executive')),
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists meeting_briefs (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid references meetings(id) on delete set null,
  user_id uuid references profiles(id) on delete set null,
  workspace_id uuid references workspaces(id) on delete set null,
  anonymous_session_id uuid references user_sessions(id) on delete set null,
  topic text not null,
  summary text not null,
  previous_decisions_json jsonb not null default '[]'::jsonb,
  unresolved_tasks_json jsonb not null default '[]'::jsonb,
  open_questions_json jsonb not null default '[]'::jsonb,
  suggested_topics_json jsonb not null default '[]'::jsonb,
  source_meeting_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists idx_transcript_segments_meeting_start
  on transcript_segments(meeting_id, start_time);

create index if not exists idx_meetings_share_token
  on meetings(share_token)
  where share_token is not null;

create index if not exists idx_speakers_meeting_speaker
  on speakers(meeting_id, speaker_id);

create index if not exists idx_meetings_user_created on meetings(user_id, created_at desc) where deleted_at is null;
create index if not exists idx_meetings_anon_created on meetings(anonymous_session_id, created_at desc) where deleted_at is null;
create index if not exists idx_meetings_platform on meetings(platform) where deleted_at is null;
create index if not exists idx_share_links_token on share_links(token) where revoked_at is null;
create index if not exists idx_meeting_tasks_meeting on meeting_tasks(meeting_id, created_at);
create index if not exists idx_meeting_tasks_status on meeting_tasks(status);
create index if not exists idx_meeting_decisions_meeting on meeting_decisions(meeting_id, created_at);
create index if not exists idx_meeting_translations_meeting_lang on meeting_translations(meeting_id, target_language);
create index if not exists idx_meeting_chat_meeting on meeting_chat_messages(meeting_id, created_at);
create index if not exists idx_meeting_embeddings_meeting on meeting_embeddings(meeting_id);
create index if not exists idx_meeting_embeddings_owner on meeting_embeddings(user_id, workspace_id, anonymous_session_id);
create index if not exists idx_meeting_emails_meeting on meeting_emails(meeting_id, created_at desc);

alter table profiles enable row level security;
alter table workspaces enable row level security;
alter table workspace_members enable row level security;
alter table user_sessions enable row level security;
alter table user_preferences enable row level security;
alter table meetings enable row level security;
alter table speakers enable row level security;
alter table transcript_segments enable row level security;
alter table share_links enable row level security;
alter table meeting_tasks enable row level security;
alter table meeting_decisions enable row level security;
alter table meeting_translations enable row level security;
alter table meeting_chat_messages enable row level security;
alter table meeting_embeddings enable row level security;
alter table meeting_emails enable row level security;
alter table meeting_briefs enable row level security;
alter table schema_migrations enable row level security;

insert into schema_migrations (version, description)
values
  ('001_initial_schema', 'Initial meetings, speakers, transcript_segments tables, indexes, and RLS'),
  ('002_voxora_core', 'VOXORA profiles, workspaces, anonymous user_sessions, preferences, share_links, and meetings metadata'),
  ('003_voxora_intelligence', 'VOXORA tasks, decisions, translations, chat, embeddings, emails, and briefs tables')
on conflict (version) do nothing;
