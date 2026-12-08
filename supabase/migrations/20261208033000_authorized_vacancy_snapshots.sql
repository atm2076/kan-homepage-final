-- Independent, administrator-only provider snapshots. Never publish these rows as advertisements.
create table if not exists public.khan_vacancy_snapshots (
  provider_id text primary key,
  provider_name text not null,
  rows jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  last_success_at timestamptz,
  last_attempt_at timestamptz not null default now(),
  last_error text,
  check (char_length(provider_id) between 1 and 64)
);
alter table public.khan_vacancy_snapshots enable row level security;
revoke all on public.khan_vacancy_snapshots from anon, authenticated;
grant select, insert, update on public.khan_vacancy_snapshots to service_role;
