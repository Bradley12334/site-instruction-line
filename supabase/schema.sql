-- Site Instruction Line: run this once in Supabase > SQL Editor > New query.

create sequence if not exists instruction_ref_seq;

create table if not exists instructions (
  id uuid primary key default gen_random_uuid(),
  ref text unique not null default ('SI-' || lpad(nextval('instruction_ref_seq')::text, 4, '0')),
  status text not null default 'taking_details' check (status in (
    'taking_details', 'awaiting_confirmation', 'calling_manager', 'confirmed',
    'confirmed_with_changes', 'disputed', 'no_answer', 'incomplete')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- who rang in
  caller_phone text,
  caller_name text,
  caller_company text,
  caller_trade text,
  site_name text,

  -- the instruction
  given_by_name text,
  given_by_role text,
  given_at text,            -- as spoken, e.g. "today about nine"
  description text,
  location_level text,
  location_area text,
  drawing_ref text,
  labour text,
  materials text,
  plant text,
  delay text,
  readback_confirmed boolean not null default false,

  -- the site manager's answer
  manager_name text,
  manager_phone text,
  manager_outcome text check (manager_outcome in ('confirmed', 'confirmed_with_changes', 'disputed', 'no_answer')),
  manager_changes text,
  manager_reason text,
  original_details jsonb,   -- the caller's version, kept if the manager changes anything

  call_sid text,
  manager_call_sid text,
  transcript jsonb not null default '[]'::jsonb,
  email_sent_at timestamptz
);

create table if not exists call_events (
  id bigint generated always as identity primary key,
  instruction_id uuid references instructions(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null,
  detail jsonb not null default '{}'::jsonb
);

create index if not exists call_events_instruction_idx on call_events (instruction_id, at);
create index if not exists instructions_created_idx on instructions (created_at desc);

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists instructions_touch on instructions;
create trigger instructions_touch before update on instructions
for each row execute function touch_updated_at();

-- Only the server (Supabase secret key, sb_secret_...) reads and writes. No public policies,
-- so the anon key can't see phone numbers or transcripts.
alter table instructions enable row level security;
alter table call_events enable row level security;
