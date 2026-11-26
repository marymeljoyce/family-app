-- Base tables. The first migration: everything else in supabase/migrations/
-- applies on top of this, in filename order. (Formerly schema.sql.)

-- Families and members
create table families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'UTC',
  created_at timestamptz default now()
);

create table members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  user_id uuid references auth.users(id),      -- null for children (parent-managed)
  display_name text not null,
  role text not null check (role in ('parent','child','other_caregiver')),
  birthdate date,                               -- required for children
  color text default '#4F8EF7',
  created_at timestamptz default now()
);

-- Lookup: development domains and time types
create table domains (
  id serial primary key,
  key text unique not null,   -- physical, language, social_emotional, cognitive_creative, independence
  label text not null
);

create type time_type as enum
  ('one_on_one','family','couple','personal','work','school','other');

create type involvement as enum ('parent_led','parent_present','independent');

-- Events
create table events (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  recurrence_rule text,                         -- RFC 5545 RRULE
  time_type time_type not null default 'other',
  involvement involvement,
  notes text,
  is_private boolean default false,
  status text default 'planned' check (status in ('planned','done','skipped')),
  external_id text,                             -- for Google/Apple sync
  created_by uuid references members(id),
  created_at timestamptz default now()
);

create table event_attendees (
  event_id uuid references events(id) on delete cascade,
  member_id uuid references members(id) on delete cascade,
  is_lead boolean default false,                -- who led the activity
  primary key (event_id, member_id)
);

create table event_domains (
  event_id uuid references events(id) on delete cascade,
  child_id uuid references members(id) on delete cascade,
  domain_id int references domains(id),
  primary key (event_id, child_id, domain_id)
);

create table checkins (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id) on delete cascade,
  member_id uuid references members(id),
  quality smallint check (quality between 1 and 5),
  mood text,
  created_at timestamptz default now()
);

-- Goals
create table goals (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  owner_member_id uuid references members(id),  -- null = whole family
  title text not null,
  metric text not null check (metric in ('minutes','sessions')),
  target numeric not null,
  period text not null check (period in ('week','month')),
  domain_id int references domains(id),         -- optional filter
  time_type time_type,                          -- optional filter
  child_id uuid references members(id),         -- optional: goal about one child
  active boolean default true
);

-- Journal
create table milestones (
  id uuid primary key default gen_random_uuid(),
  child_id uuid not null references members(id) on delete cascade,
  occurred_on date not null,
  note text,
  photo_path text,
  domain_id int references domains(id),
  created_by uuid references members(id)
);

-- Generated insights
create table insights (
  id uuid primary key default gen_random_uuid(),
  family_id uuid references families(id) on delete cascade,
  week_start date not null,
  kind text not null,         -- gap_one_on_one, domain_drop, personal_time_low, conflict
  member_id uuid references members(id),
  message text not null,
  severity text default 'info',
  created_at timestamptz default now()
);
