-- Generalize a family ledger into personal, household, company, or team entities.
alter table public.households rename to entities;
alter table public.household_members rename to entity_members;
alter table public.budgets rename column household_id to entity_id;
alter table public.expenses rename column household_id to entity_id;
alter table public.settlements rename column household_id to entity_id;
alter table public.receipt_assets rename column household_id to entity_id;
alter table public.audit_logs rename column household_id to scope_entity_id;
alter table public.entities add column kind text not null default 'household' check (kind in ('personal','household','company','team'));
alter table public.entity_members drop constraint household_members_pkey;
alter table public.entity_members add primary key (household_id,user_id);
alter table public.entity_members rename column household_id to entity_id;
alter table public.entity_members drop constraint household_members_role_check;
alter table public.entity_members add constraint entity_members_role_check check (role in ('owner','admin','member','viewer'));
update public.entity_members set role='owner' where role='admin' and user_id in (select created_by from public.entities where entities.id=entity_members.entity_id);

create table public.entity_invites (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references public.entities(id) on delete cascade,
  phone_e164 text not null,
  role text not null default 'member' check (role in ('admin','member','viewer')),
  invited_by uuid not null references auth.users(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique(entity_id, phone_e164)
);

create or replace function public.is_entity_member(target_entity uuid) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from entity_members where entity_id=target_entity and user_id=auth.uid())
$$;
create or replace function public.is_entity_admin(target_entity uuid) returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from entity_members where entity_id=target_entity and user_id=auth.uid() and role in ('owner','admin'))
$$;
create or replace function public.create_entity(entity_name text, entity_kind text, monthly_budget_minor bigint default 0, entity_currency text default 'INR') returns uuid language plpgsql security definer set search_path=public as $$
declare new_entity_id uuid := gen_random_uuid();
begin
  if entity_kind not in ('personal','household','company','team') then raise exception 'Unsupported entity kind'; end if;
  insert into entities(id,name,kind,created_by) values(new_entity_id,entity_name,entity_kind,auth.uid());
  insert into entity_members(entity_id,user_id,role) values(new_entity_id,auth.uid(),'owner');
  insert into budgets(entity_id,month,amount_minor,currency) values(new_entity_id,date_trunc('month',current_date)::date,monthly_budget_minor,entity_currency);
  insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(new_entity_id,auth.uid(),'entity.created','entity',new_entity_id);
  return new_entity_id;
end $$;

drop policy if exists "read household" on public.entities;
drop policy if exists "create household" on public.entities;
drop policy if exists "read members" on public.entity_members;
drop policy if exists "admins manage members" on public.entity_members;
drop policy if exists "members read budgets" on public.budgets;
drop policy if exists "admins manage budgets" on public.budgets;
drop policy if exists "members read expenses" on public.expenses;
drop policy if exists "members submit pending expense" on public.expenses;
drop policy if exists "admins update expenses" on public.expenses;
drop policy if exists "members read settlements" on public.settlements;
drop policy if exists "admins manage settlements" on public.settlements;
drop policy if exists "members read receipts" on public.receipt_assets;
drop policy if exists "members create receipts" on public.receipt_assets;
drop policy if exists "members read audit logs" on public.audit_logs;
create policy "read entities" on public.entities for select using (public.is_entity_member(id));
create policy "create entities" on public.entities for insert with check (created_by=auth.uid());
create policy "read entity members" on public.entity_members for select using (public.is_entity_member(entity_id));
create policy "admins manage entity members" on public.entity_members for all using (public.is_entity_admin(entity_id)) with check (public.is_entity_admin(entity_id));
create policy "read entity budgets" on public.budgets for select using (public.is_entity_member(entity_id));
create policy "admins manage entity budgets" on public.budgets for all using (public.is_entity_admin(entity_id)) with check (public.is_entity_admin(entity_id));
create policy "read entity expenses" on public.expenses for select using (public.is_entity_member(entity_id));
create policy "members submit entity expenses" on public.expenses for insert with check (public.is_entity_member(entity_id) and submitted_by=auth.uid() and status='pending' and payer_user_id is not null and allocation_type is not null);
create policy "admins update entity expenses" on public.expenses for update using (public.is_entity_admin(entity_id));
create policy "read entity settlements" on public.settlements for select using (public.is_entity_member(entity_id));
create policy "admins manage entity settlements" on public.settlements for all using (public.is_entity_admin(entity_id));
create policy "read entity receipts" on public.receipt_assets for select using (public.is_entity_member(entity_id));
create policy "members create entity receipts" on public.receipt_assets for insert with check (created_by=auth.uid() and public.is_entity_member(entity_id));
create policy "read entity audits" on public.audit_logs for select using (public.is_entity_member(scope_entity_id));
alter table public.entity_invites enable row level security;
create policy "admins manage invites" on public.entity_invites for all using (public.is_entity_admin(entity_id)) with check (public.is_entity_admin(entity_id));

-- Reports count only approved expenses, so drafts/pending items never distort totals.
create or replace view public.entity_expense_daily as select entity_id,expense_date,currency,sum(amount_minor) total_minor,count(*) expense_count from expenses where status='approved' group by entity_id,expense_date,currency;
create or replace view public.entity_expense_weekly as select entity_id,date_trunc('week',expense_date)::date week_start,currency,sum(amount_minor) total_minor,count(*) expense_count from expenses where status='approved' group by entity_id,date_trunc('week',expense_date)::date,currency;
create or replace view public.entity_expense_monthly as select entity_id,date_trunc('month',expense_date)::date month_start,currency,sum(amount_minor) total_minor,count(*) expense_count from expenses where status='approved' group by entity_id,date_trunc('month',expense_date)::date,currency;
