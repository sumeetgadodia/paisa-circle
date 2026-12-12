-- A space's audience (kind) is distinct from the job it does (purpose).
alter table public.entities add column if not exists purpose text not null default 'everyday';
alter table public.entities add column if not exists starts_on date;
alter table public.entities add column if not exists ends_on date;
alter table public.entities add constraint entities_purpose_check check (purpose in ('everyday','event','trip','project','group','other'));
alter table public.entities add constraint entities_dates_check check (ends_on is null or starts_on is null or ends_on >= starts_on);

alter table public.budgets drop constraint if exists budgets_frequency_check;
alter table public.budgets add constraint budgets_frequency_check check (frequency in ('weekly','monthly','lifetime'));
alter table public.budget_rules drop constraint if exists budget_rules_frequency_check;
alter table public.budget_rules add constraint budget_rules_frequency_check check (frequency in ('weekly','monthly','lifetime'));

create or replace function public.set_budget(target_entity uuid,frequency text,amount_minor bigint) returns void language plpgsql security definer set search_path=public as $$
declare start_date date;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required'; end if;
 if frequency not in('weekly','monthly','lifetime') or amount_minor<=0 then raise exception 'Positive budget and a valid period are required'; end if;
 start_date:=case when frequency='lifetime' then current_date else date_trunc(case when frequency='weekly' then 'week' else 'month' end,now() at time zone 'Asia/Kolkata')::date end;
 insert into budget_rules values(target_entity,frequency,amount_minor,now()) on conflict(entity_id) do update set frequency=excluded.frequency,amount_minor=excluded.amount_minor,updated_at=now();
 insert into budgets(entity_id,month,amount_minor,currency,frequency) values(target_entity,start_date,amount_minor,'INR',frequency) on conflict(entity_id,month) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency;
end $$;

create or replace function public.current_budget(target_entity uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare rule budget_rules; start_date date; result budgets;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 select * into rule from budget_rules where entity_id=target_entity;
 if not found then return null; end if;
 start_date:=case when rule.frequency='lifetime' then (select min(month) from budgets where entity_id=target_entity and frequency='lifetime') else date_trunc(case when rule.frequency='weekly' then 'week' else 'month' end,now() at time zone 'Asia/Kolkata')::date end;
 insert into budgets(entity_id,month,amount_minor,currency,frequency) values(target_entity,start_date,rule.amount_minor,'INR',rule.frequency) on conflict(entity_id,month) do nothing;
 select * into result from budgets where entity_id=target_entity and month=start_date;
 return to_jsonb(result);
end $$;

create or replace function public.space_snapshot(target_entity uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare budget jsonb; start_date date; finish_date date; total bigint; fund bigint; pending int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied';end if;
 budget:=current_budget(target_entity);
 if budget is not null then
  start_date:=(budget->>'month')::date;
  finish_date:=case when budget->>'frequency'='weekly' then start_date+interval '7 days' when budget->>'frequency'='monthly' then start_date+interval '1 month' else null end;
  select coalesce(sum(amount_minor),0) into total from expenses where entity_id=target_entity and status='approved' and allocation_type='family_budget' and currency='INR' and (budget->>'frequency'='lifetime' or expense_date>=start_date) and (finish_date is null or expense_date<finish_date);
 end if;
 select coalesce(sum(amount_minor),0) into fund from space_fund_entries where entity_id=target_entity;
 select count(*) into pending from expenses where entity_id=target_entity and status='pending';
 return jsonb_build_object('budget',budget,'spent_minor',coalesce(total,0),'fund_balance_minor',fund,'pending_count',pending);
end $$;

drop function if exists public.create_space_setup(text,text,text,text[],bigint,text);
create function public.create_space_setup(space_name text,space_kind text,space_goal text,invite_phones text[],budget_amount_minor bigint default null,budget_frequency text default 'monthly',space_purpose text default 'everyday',space_start_date date default null,space_end_date date default null) returns uuid language plpgsql security definer set search_path=public as $$
declare space uuid; phone text;
begin
 if auth.uid() is null then raise exception 'Sign in required';end if;
 if space_purpose not in ('everyday','event','trip','project','group','other') then raise exception 'Choose a valid space purpose'; end if;
 if space_end_date is not null and space_start_date is not null and space_end_date<space_start_date then raise exception 'End date must be after start date'; end if;
 space:=create_entity(space_name,space_kind);
 update entities set goal=space_goal,purpose=space_purpose,starts_on=space_start_date,ends_on=space_end_date where id=space;
 delete from budgets where entity_id=space;
 if budget_amount_minor is not null then perform set_budget(space,budget_frequency,budget_amount_minor);end if;
 foreach phone in array invite_phones loop perform invite_person(space,phone,'member');end loop;
 return space;
end $$;
