-- Resolve warnings in already-applied routines as well as fresh installs.
do $$declare definition text;begin
 select pg_get_functiondef('public.submit_expense_batch(uuid,uuid,jsonb)'::regprocedure) into definition;
 execute replace(definition,'''[]'';','''[]''::jsonb;');
 select pg_get_functiondef('public.manage_member(uuid,uuid,text)'::regprocedure) into definition;
 execute replace(definition,'current_role','member_role');
end $$;

alter table expenses drop constraint expenses_payment_source_check;
alter table expenses add constraint expenses_payment_source_check check(payment_source in('member','shared_fund','advance'));
create table member_advance_entries(id uuid primary key default gen_random_uuid(),entity_id uuid not null references entities(id),user_id uuid not null references auth.users(id),amount_minor bigint not null check(amount_minor<>0),note text not null,expense_id uuid unique references expenses(id),reversal_of uuid unique references member_advance_entries(id),actor_user_id uuid not null references auth.users(id),created_at timestamptz not null default now());
alter table member_advance_entries enable row level security;
create policy "read member advances" on member_advance_entries for select using(is_entity_member(entity_id));
create or replace function public.give_advance(target_entity uuid,target_user uuid,amount_minor bigint,note text) returns void language plpgsql security definer set search_path=public as $$
declare available bigint;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required';end if;
 if amount_minor<=0 or length(trim(note))=0 or not exists(select 1 from entity_members where entity_id=target_entity and user_id=target_user) then raise exception 'Valid member, positive amount and note required';end if;
 perform 1 from entities where id=target_entity for update;
 select coalesce(sum(f.amount_minor),0) into available from space_fund_entries f where entity_id=target_entity;
 if available<amount_minor then raise exception 'Not enough shared funds';end if;
 insert into space_fund_entries(entity_id,amount_minor,note,actor_user_id) values(target_entity,-amount_minor,'Advance: '||note,auth.uid());
 insert into member_advance_entries(entity_id,user_id,amount_minor,note,actor_user_id) values(target_entity,target_user,amount_minor,note,auth.uid());
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(target_entity,auth.uid(),'advance.recorded','user',target_user,jsonb_build_object('amount_minor',amount_minor));
end $$;
create or replace function public.apply_advance_spend() returns trigger language plpgsql security definer set search_path=public as $$
declare available bigint; debit member_advance_entries;
begin
 if new.payment_source<>'advance' then return new;end if;
 perform 1 from entities where id=new.entity_id for update;
 if TG_OP='UPDATE' and old.status='approved' and new.status='voided' then
  select * into debit from member_advance_entries where expense_id=new.id;
  insert into member_advance_entries(entity_id,user_id,amount_minor,note,actor_user_id,reversal_of) values(new.entity_id,new.payer_user_id,new.amount_minor,'Reversed expense',auth.uid(),debit.id) on conflict(reversal_of) do nothing;
 elsif new.status='approved' and not exists(select 1 from member_advance_entries where expense_id=new.id) then
  select coalesce(sum(amount_minor),0) into available from member_advance_entries where entity_id=new.entity_id and user_id=new.payer_user_id;
  if available<new.amount_minor then raise exception 'Not enough member advance balance';end if;
  insert into member_advance_entries(entity_id,user_id,amount_minor,note,expense_id,actor_user_id) values(new.entity_id,new.payer_user_id,-new.amount_minor,'Expense paid from advance',new.id,new.submitted_by);
 end if;
 return new;
end $$;
create trigger apply_advance_spend after insert or update on expenses for each row execute function apply_advance_spend();

alter table settlements add column expense_id uuid unique references expenses(id);
create or replace function public.reimburse_expense(expense_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare row expenses; available bigint;
begin
 select * into row from expenses where id=expense_id for update;
 if not found or not is_entity_admin(row.entity_id) then raise exception 'Admin access required';end if;
 if row.status<>'approved' or row.payment_source<>'member' then raise exception 'Only approved out-of-pocket expenses can be reimbursed';end if;
 if exists(select 1 from settlements s where s.expense_id=row.id and status='paid') then return;end if;
 perform 1 from entities where id=row.entity_id for update;
 select coalesce(sum(amount_minor),0) into available from space_fund_entries where entity_id=row.entity_id;
 if available<row.amount_minor then raise exception 'Not enough shared funds';end if;
 insert into settlements(entity_id,from_user_id,to_user_id,amount_minor,currency,status,paid_at,expense_id) values(row.entity_id,auth.uid(),row.payer_user_id,row.amount_minor,row.currency,'paid',now(),row.id);
 insert into space_fund_entries(entity_id,amount_minor,note,actor_user_id) values(row.entity_id,-row.amount_minor,'Reimbursement: '||row.merchant,auth.uid());
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(row.entity_id,auth.uid(),'expense.reimbursed','expense',row.id);
end $$;
create or replace function public.prevent_reimbursed_edit() returns trigger language plpgsql set search_path=public as $$
begin
 if exists(select 1 from settlements where expense_id=old.id and status='paid') and row(new.status,new.amount_minor,new.payer_user_id,new.payment_source) is distinct from row(old.status,old.amount_minor,old.payer_user_id,old.payment_source) then raise exception 'Reimbursed expenses cannot be reversed or changed directly';end if;
 return new;
end $$;
create trigger prevent_reimbursed_edit before update on expenses for each row execute function prevent_reimbursed_edit();

create or replace function public.create_space_setup(space_name text,space_kind text,space_goal text,invite_phones text[],budget_amount_minor bigint default null,budget_frequency text default 'monthly') returns uuid language plpgsql security definer set search_path=public as $$
declare space uuid; phone text;
begin
 if auth.uid() is null then raise exception 'Sign in required';end if;
 space:=create_entity(space_name,space_kind);
 update entities set goal=space_goal where id=space;
 delete from budgets where entity_id=space;
 if budget_amount_minor is not null then perform set_budget(space,budget_frequency,budget_amount_minor);end if;
 foreach phone in array invite_phones loop perform invite_person(space,phone,'member');end loop;
 return space;
end $$;

-- Restrict all application functions to authenticated users. Internal helpers
-- still validate auth.uid() and space membership before making changes.
revoke execute on all functions in schema public from public,anon;
grant execute on all functions in schema public to authenticated;
