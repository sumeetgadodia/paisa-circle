-- Repair legacy helper bodies after the household -> entity migration.
create or replace function public.is_member(target_household uuid) returns boolean language sql stable security definer set search_path=public as $$select public.is_entity_member(target_household)$$;
create or replace function public.is_admin(target_household uuid) returns boolean language sql stable security definer set search_path=public as $$select public.is_entity_admin(target_household)$$;
drop policy if exists "members read splits" on expense_splits;
drop policy if exists "admins manage splits" on expense_splits;
drop policy if exists "members read approvals" on expense_approvals;
drop policy if exists "admins create approvals" on expense_approvals;
create policy "read splits by entity" on expense_splits for select using(exists(select 1 from expenses e where e.id=expense_id and is_entity_member(e.entity_id)));
create policy "read approvals by entity" on expense_approvals for select using(exists(select 1 from expenses e where e.id=expense_id and is_entity_member(e.entity_id)));
revoke update,delete on public.expenses from authenticated,anon;
revoke insert,update,delete on public.expense_approvals,public.settlements,public.expense_splits from authenticated,anon;
revoke insert,update,delete on public.entity_members from authenticated,anon;

alter table expenses drop constraint expenses_status_check;
alter table expenses add constraint expenses_status_check check(status in('draft','pending','approved','declined','voided'));
create table expense_batches(entity_id uuid references entities(id),batch_key uuid,submitted_by uuid references auth.users(id),result jsonb not null,primary key(entity_id,batch_key));
alter table expense_batches enable row level security;
create or replace function public.submit_expense_batch(target_entity uuid,batch_key uuid,items jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare item jsonb; saved expenses; result jsonb:='[]'; cached expense_batches;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(target_entity::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=target_entity and b.batch_key=submit_expense_batch.batch_key;
 if found then if cached.submitted_by<>auth.uid() then raise exception 'Batch belongs to another user'; end if; return cached.result; end if;
 if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 30 then raise exception 'Submit between 1 and 30 expenses'; end if;
 for item in select * from jsonb_array_elements(items) loop
  if coalesce(length(trim(item->>'merchant')),0)=0 or (item->>'amount_minor')::bigint<=0 then raise exception 'Description and positive amount required'; end if;
  if coalesce(item->>'currency','INR')<>'INR' then raise exception 'This release supports INR expenses'; end if;
  insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions)
  values(target_entity,auth.uid(),left(item->>'merchant',160),(item->>'amount_minor')::bigint,'INR',coalesce(item->>'category','Other'),coalesce((item->>'expense_date')::date,current_date),(item->>'payer_user_id')::uuid,'family_budget',coalesce(item->>'payment_source','member'),coalesce(item->'intake_suggestions','{}')) returning * into saved;
  insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(target_entity,auth.uid(),'expense.submitted','expense',saved.id);
  result:=result||jsonb_build_array(to_jsonb(saved));
 end loop;
 insert into expense_batches values(target_entity,batch_key,auth.uid(),result);
 return result;
end $$;

create or replace function public.decide_expense(expense_id uuid,decision text,decision_note text default '') returns jsonb language plpgsql security definer set search_path=public as $$
declare row expenses;
begin
 select * into row from expenses where id=expense_id for update;
 if not found or not is_entity_admin(row.entity_id) then raise exception 'Admin access required'; end if;
 if decision not in('approved','declined') then raise exception 'Invalid decision'; end if;
 if row.status=decision then return to_jsonb(row); end if;
 if row.status<>'pending' then raise exception 'Expense is no longer pending'; end if;
 update expenses set status=decision,updated_at=now() where id=expense_id returning * into row;
 insert into expense_approvals(expense_id,admin_user_id,decision,note) values(row.id,auth.uid(),decision,decision_note);
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(row.entity_id,auth.uid(),'expense.'||decision,'expense',row.id,jsonb_build_object('note',decision_note));
 return to_jsonb(row);
end $$;

alter table space_fund_entries add column reversal_of uuid unique references space_fund_entries(id);
create or replace function public.debit_shared_fund() returns trigger language plpgsql security definer set search_path=public as $$
declare available bigint; debit space_fund_entries;
begin
 if TG_OP='UPDATE' and old.status='approved' then
  if row(new.amount_minor,new.entity_id,new.payment_source,new.payer_user_id) is distinct from row(old.amount_minor,old.entity_id,old.payment_source,old.payer_user_id) then raise exception 'Reverse an approved expense before changing its payment'; end if;
  if new.status not in('approved','voided') then raise exception 'Approved expenses must be reversed'; end if;
  if new.status='voided' and old.payment_source='shared_fund' then
   perform 1 from entities where id=new.entity_id for update;
   select * into debit from space_fund_entries where expense_id=new.id;
   insert into space_fund_entries(entity_id,amount_minor,note,actor_user_id,reversal_of) values(new.entity_id,old.amount_minor,'Reversed expense',auth.uid(),debit.id) on conflict(reversal_of) do nothing;
  end if;
 end if;
 if new.status='approved' and new.payment_source='shared_fund' and not exists(select 1 from space_fund_entries where expense_id=new.id) then
  perform 1 from entities where id=new.entity_id for update;
  select coalesce(sum(amount_minor),0) into available from space_fund_entries where entity_id=new.entity_id;
  if available<new.amount_minor then raise exception 'Not enough shared funds. Ask an admin to record funds first.'; end if;
  insert into space_fund_entries(entity_id,amount_minor,note,expense_id,actor_user_id) values(new.entity_id,-new.amount_minor,'Expense paid from shared funds',new.id,new.submitted_by);
 end if;
 return new;
end $$;
create or replace function public.reverse_expense(expense_id uuid,reason text) returns void language plpgsql security definer set search_path=public as $$
declare row expenses;
begin
 select * into row from expenses where id=expense_id for update;
 if not found or not is_entity_admin(row.entity_id) then raise exception 'Admin access required'; end if;
 if length(trim(reason))=0 then raise exception 'Give a reason'; end if;
 if row.status='voided' then return; end if;
 update expenses set status='voided',updated_at=now() where id=row.id;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(row.entity_id,auth.uid(),'expense.reversed','expense',row.id,jsonb_build_object('reason',reason));
end $$;
create or replace function public.correct_expense(expense_id uuid,description text,amount_minor bigint,expense_date date,category text) returns uuid language plpgsql security definer set search_path=public as $$
declare row expenses; replacement uuid;
begin
 select * into row from expenses where id=expense_id for update;
 if not found or not is_entity_admin(row.entity_id) then raise exception 'Admin access required'; end if;
 if row.status not in('approved','pending') then raise exception 'Only active expenses can be corrected'; end if;
 if amount_minor<=0 or length(trim(description))=0 or expense_date is null then raise exception 'Description, positive amount and date required'; end if;
 perform reverse_expense(row.id,'Corrected by admin');
 insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions)
 values(row.entity_id,auth.uid(),description,amount_minor,row.currency,category,expense_date,row.payer_user_id,row.allocation_type,row.payment_source,jsonb_build_object('corrects',row.id)) returning id into replacement;
 update receipt_assets set expense_id=replacement where receipt_assets.expense_id=row.id;
 return replacement;
end $$;

alter table entity_invites add column revoked_at timestamptz;
alter table entity_invites add column declined_at timestamptz;
revoke insert,update,delete on public.entity_invites from authenticated,anon;
create or replace function public.invite_person(target_entity uuid,phone text,invite_role text default 'member') returns uuid language plpgsql security definer set search_path=public,extensions as $$
declare invitation uuid;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required'; end if;
 if phone !~ '^\+[1-9][0-9]{7,14}$' or invite_role not in('admin','member','viewer') then raise exception 'Valid phone and role required'; end if;
 insert into entity_invites(entity_id,phone_e164,role,invited_by,token_hash,expires_at) values(target_entity,phone,invite_role,auth.uid(),encode(gen_random_bytes(32),'hex'),now()+interval '7 days')
 on conflict(entity_id,phone_e164) do update set role=excluded.role,invited_by=auth.uid(),expires_at=excluded.expires_at,accepted_at=null,revoked_at=null,declined_at=null returning id into invitation;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(target_entity,auth.uid(),'invitation.created','invite',invitation);
 return invitation;
end $$;
create or replace function public.my_invitations() returns table(id uuid,entity_id uuid,space_name text,role text,expires_at timestamptz) language sql stable security definer set search_path=public as $$
 select i.id,i.entity_id,e.name,i.role,i.expires_at from entity_invites i join entities e on e.id=i.entity_id join auth.users u on u.id=auth.uid()
 where ltrim(i.phone_e164,'+')=ltrim(u.phone,'+') and i.accepted_at is null and i.revoked_at is null and i.declined_at is null and i.expires_at>now()
$$;
create or replace function public.respond_invitation(invitation_id uuid,accept boolean) returns uuid language plpgsql security definer set search_path=public as $$
declare invitation entity_invites; phone text;
begin
 select u.phone into phone from auth.users u where u.id=auth.uid();
 select * into invitation from entity_invites where id=invitation_id for update;
 if phone is null or not found or ltrim(invitation.phone_e164,'+')<>ltrim(phone,'+') or invitation.revoked_at is not null or invitation.declined_at is not null or invitation.expires_at<=now() then raise exception 'Invitation unavailable'; end if;
 if invitation.accepted_at is not null then return invitation.entity_id; end if;
 if accept then insert into entity_members(entity_id,user_id,role) values(invitation.entity_id,auth.uid(),invitation.role) on conflict do nothing;update entity_invites set accepted_at=now() where id=invitation_id;
 else update entity_invites set declined_at=now() where id=invitation_id;end if;
 return invitation.entity_id;
end $$;
create or replace function public.revoke_invitation(invitation_id uuid) returns void language plpgsql security definer set search_path=public as $$
begin
 update entity_invites set revoked_at=now() where id=invitation_id and is_entity_admin(entity_id) and accepted_at is null;
 if not found then raise exception 'Invitation unavailable'; end if;
end $$;
-- The legacy bulk acceptance function must respect revocation and decline.
create or replace function public.accept_my_invites() returns integer language plpgsql security definer set search_path=public as $$
declare i record; total integer:=0;
begin for i in select * from my_invitations() loop perform respond_invitation(i.id,true);total:=total+1;end loop;return total;end $$;
create or replace function public.manage_member(target_entity uuid,target_user uuid,new_role text) returns void language plpgsql security definer set search_path=public as $$
declare current_role text;
begin
 perform 1 from entities where id=target_entity for update;
 if not is_entity_admin(target_entity) then raise exception 'Admin access required'; end if;
 select role into current_role from entity_members where entity_id=target_entity and user_id=target_user;
 if current_role='owner' then raise exception 'The owner cannot be removed or demoted'; end if;
 if new_role='remove' then delete from entity_members where entity_id=target_entity and user_id=target_user;
 elsif new_role in('admin','member','viewer') then update entity_members set role=new_role where entity_id=target_entity and user_id=target_user;
 else raise exception 'Invalid role';end if;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(target_entity,auth.uid(),'member.changed','user',target_user,jsonb_build_object('role',new_role));
end $$;

create table budget_rules(entity_id uuid primary key references entities(id),frequency text not null check(frequency in('weekly','monthly')),amount_minor bigint not null check(amount_minor>0),updated_at timestamptz not null default now());
alter table budget_rules enable row level security;
create policy "read budget rules" on budget_rules for select using(is_entity_member(entity_id));
insert into budget_rules(entity_id,frequency,amount_minor) select distinct on(entity_id) entity_id,frequency,amount_minor from budgets where amount_minor>0 order by entity_id,month desc;
create or replace function public.set_budget(target_entity uuid,frequency text,amount_minor bigint) returns void language plpgsql security definer set search_path=public as $$
declare start date;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required'; end if;
 if frequency not in('weekly','monthly') or amount_minor<=0 then raise exception 'Positive budget and weekly/monthly frequency required'; end if;
 start:=date_trunc(case when frequency='weekly' then 'week' else 'month' end,now() at time zone 'Asia/Kolkata')::date;
 insert into budget_rules values(target_entity,frequency,amount_minor,now()) on conflict(entity_id) do update set frequency=excluded.frequency,amount_minor=excluded.amount_minor,updated_at=now();
 insert into budgets(entity_id,month,amount_minor,currency,frequency) values(target_entity,start,amount_minor,'INR',frequency) on conflict(entity_id,month) do update set amount_minor=excluded.amount_minor,frequency=excluded.frequency;
end $$;
create or replace function public.current_budget(target_entity uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare rule budget_rules; start date; result budgets;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 select * into rule from budget_rules where entity_id=target_entity;
 if not found then return null; end if;
 start:=date_trunc(case when rule.frequency='weekly' then 'week' else 'month' end,now() at time zone 'Asia/Kolkata')::date;
 insert into budgets(entity_id,month,amount_minor,currency,frequency) values(target_entity,start,rule.amount_minor,'INR',rule.frequency) on conflict(entity_id,month) do nothing;
 select * into result from budgets where entity_id=target_entity and month=start;
 return to_jsonb(result);
end $$;

create table chat_sessions(entity_id uuid references entities(id),user_id uuid references auth.users(id),messages jsonb not null default '[]',drafts jsonb not null default '[]',updated_at timestamptz not null default now(),primary key(entity_id,user_id));
alter table chat_sessions enable row level security;
create policy "own conversation" on chat_sessions for all using(user_id=auth.uid() and is_entity_member(entity_id)) with check(user_id=auth.uid() and is_entity_member(entity_id));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('receipts','receipts',false,5242880,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;
create policy "read member receipts" on storage.objects for select to authenticated using(bucket_id='receipts' and exists(select 1 from entities e where e.id::text=(storage.foldername(name))[1] and is_entity_member(e.id)));
create policy "upload own receipts" on storage.objects for insert to authenticated with check(bucket_id='receipts' and (storage.foldername(name))[2]=auth.uid()::text and exists(select 1 from entities e where e.id::text=(storage.foldername(name))[1] and is_entity_member(e.id)));
create or replace function public.validate_receipt() returns trigger language plpgsql set search_path=public as $$
begin
 if new.expense_id is not null and not exists(select 1 from expenses where id=new.expense_id and entity_id=new.entity_id) then raise exception 'Receipt and expense must belong to the same space';end if;
 if split_part(new.storage_path,'/',1)<>new.entity_id::text or split_part(new.storage_path,'/',2)<>new.created_by::text then raise exception 'Invalid receipt path';end if;
 return new;
end $$;
create trigger validate_receipt before insert or update on receipt_assets for each row execute function validate_receipt();

create table api_usage(user_id uuid references auth.users(id),minute timestamptz,hits int not null,primary key(user_id,minute));
alter table api_usage enable row level security;
create or replace function public.claim_intake_slot(target_entity uuid) returns boolean language plpgsql security definer set search_path=public as $$
declare hits int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied';end if;
 insert into api_usage values(auth.uid(),date_trunc('minute',now()),1) on conflict(user_id,minute) do update set hits=api_usage.hits+1 returning api_usage.hits into hits;
 return hits<=20;
end $$;
