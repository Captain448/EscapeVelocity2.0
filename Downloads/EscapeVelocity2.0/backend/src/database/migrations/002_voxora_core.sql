-- VOXORA Forward Migration 002: Platform metadata, language, auth, workspaces, anonymous sessions, preferences, share links
-- Preserves 001_initial_schema.sql cleanly without destructive changes.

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

-- Extend meetings table with VOXORA platform, language, and ownership columns
alter table meetings add column if not exists platform text not null default 'browser_tab';
alter table meetings add column if not exists source_mode text not null default 'tab';
alter table meetings add column if not exists language text not null default 'en';
alter table meetings add column if not exists translation_target_language text;
alter table meetings add column if not exists user_id uuid references profiles(id) on delete set null;
alter table meetings add column if not exists workspace_id uuid references workspaces(id) on delete set null;
alter table meetings add column if not exists anonymous_session_id uuid references user_sessions(id) on delete set null;
alter table meetings add column if not exists deleted_at timestamptz;

create index if not exists idx_meetings_user_created on meetings(user_id, created_at desc) where deleted_at is null;
create index if not exists idx_meetings_anon_created on meetings(anonymous_session_id, created_at desc) where deleted_at is null;
create index if not exists idx_meetings_platform on meetings(platform) where deleted_at is null;

-- Dedicated share_links audit/management table (supplements meetings.share_token)
create table if not exists share_links (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references meetings(id) on delete cascade,
  token text not null unique,
  created_by uuid references profiles(id) on delete set null,
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_share_links_token on share_links(token) where revoked_at is null;

alter table profiles enable row level security;
alter table workspaces enable row level security;
alter table workspace_members enable row level security;
alter table user_sessions enable row level security;
alter table user_preferences enable row level security;
alter table share_links enable row level security;

insert into schema_migrations (version, description)
values ('002_voxora_core', 'VOXORA profiles, workspaces, anonymous user_sessions, preferences, share_links, and meetings metadata')
on conflict (version) do nothing;
