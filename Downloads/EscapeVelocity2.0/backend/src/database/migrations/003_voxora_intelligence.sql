-- VOXORA Forward Migration 003: Tasks, Decisions, Translations, Ask AI Chat, Embeddings (Memory), Emails, Briefs

-- Action items & structured tasks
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

create index if not exists idx_meeting_tasks_meeting on meeting_tasks(meeting_id, created_at);
create index if not exists idx_meeting_tasks_status on meeting_tasks(status);

-- Tracked decisions (5 statuses: proposed, confirmed, conditional, pending, rejected)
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

create index if not exists idx_meeting_decisions_meeting on meeting_decisions(meeting_id, created_at);

-- Live / post-meeting translations (original transcript_segments remain untouched)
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

create index if not exists idx_meeting_translations_meeting_lang on meeting_translations(meeting_id, target_language);

-- Ask Your Meeting AI chat history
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

create index if not exists idx_meeting_chat_meeting on meeting_chat_messages(meeting_id, created_at);

-- Cross-meeting semantic memory chunks (stored as float8[] / jsonb so works without requiring pgvector extension)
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

create index if not exists idx_meeting_embeddings_meeting on meeting_embeddings(meeting_id);
create index if not exists idx_meeting_embeddings_owner on meeting_embeddings(user_id, workspace_id, anonymous_session_id);

-- Smart follow-up emails
create table if not exists meeting_emails (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  tone text not null default 'professional' check (tone in ('professional', 'concise', 'friendly', 'executive')),
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_meeting_emails_meeting on meeting_emails(meeting_id, created_at desc);

-- Personalized pre-meeting briefs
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

alter table meeting_tasks enable row level security;
alter table meeting_decisions enable row level security;
alter table meeting_translations enable row level security;
alter table meeting_chat_messages enable row level security;
alter table meeting_embeddings enable row level security;
alter table meeting_emails enable row level security;
alter table meeting_briefs enable row level security;

insert into schema_migrations (version, description)
values ('003_voxora_intelligence', 'VOXORA tasks, decisions, translations, chat, embeddings, emails, and briefs tables')
on conflict (version) do nothing;
