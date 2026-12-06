alter table public.expenses add column intake_suggestions jsonb not null default '{}'::jsonb;
