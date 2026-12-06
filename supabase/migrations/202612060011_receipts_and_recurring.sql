alter table chat_sessions add column metadata jsonb not null default '{}';
alter table chat_sessions add constraint chat_message_limit check(jsonb_typeof(messages)='array' and jsonb_array_length(messages)<=100 and jsonb_typeof(drafts)='array' and jsonb_array_length(drafts)<=30);
create table expense_receipts(expense_id uuid references expenses(id),asset_id uuid references receipt_assets(id),primary key(expense_id,asset_id));
alter table expense_receipts enable row level security;
create policy "read expense receipt links" on expense_receipts for select using(exists(select 1 from expenses where id=expense_id and is_entity_member(entity_id)));
create or replace function public.attach_receipt(asset_id uuid,expense_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare asset receipt_assets; row expenses; eid uuid;
begin
 select * into asset from receipt_assets where id=asset_id;
 if not found or asset.created_by<>auth.uid() or not is_entity_member(asset.entity_id) then raise exception 'Receipt access denied';end if;
 foreach eid in array expense_ids loop
  select * into row from expenses where id=eid;
  if not found or row.entity_id<>asset.entity_id or (row.submitted_by<>auth.uid() and not is_entity_admin(row.entity_id)) then raise exception 'Expense and receipt must belong to your space';end if;
  insert into expense_receipts values(eid,asset.id) on conflict do nothing;
 end loop;
end $$;
create or replace function public.expense_receipt_assets(target_expense uuid) returns setof receipt_assets language sql stable security definer set search_path=public as $$
 select a.* from receipt_assets a where exists(select 1 from expenses e where e.id=target_expense and is_entity_member(e.entity_id)) and
 (a.expense_id=target_expense or exists(select 1 from expense_receipts r where r.expense_id=target_expense and r.asset_id=a.id))
$$;
create or replace function public.can_record(target_entity uuid) returns boolean language sql stable security definer set search_path=public as $$select exists(select 1 from entity_members where entity_id=target_entity and user_id=auth.uid() and role in('owner','admin','member'))$$;
drop policy "upload own receipts" on storage.objects;
create policy "upload own receipts" on storage.objects for insert to authenticated with check(bucket_id='receipts' and (storage.foldername(name))[2]=auth.uid()::text and exists(select 1 from entities e where e.id::text=(storage.foldername(name))[1] and can_record(e.id)));
drop policy "members create entity receipts" on receipt_assets;
create policy "members create entity receipts" on receipt_assets for insert with check(created_by=auth.uid() and can_record(entity_id));
create table recurring_rules(id uuid primary key default gen_random_uuid(),entity_id uuid not null references entities(id),source_expense_id uuid unique not null references expenses(id),frequency text not null check(frequency in('weekly','monthly')),next_due date not null,active boolean not null default true,created_by uuid not null references auth.users(id),created_at timestamptz not null default now());
alter table recurring_rules enable row level security;
create policy "read recurring rules" on recurring_rules for select using(is_entity_member(entity_id));
create or replace function public.capture_confirmed_recurrence() returns trigger language plpgsql security definer set search_path=public as $$
declare frequency text;
begin
 if new.status='voided' then update recurring_rules set active=false where source_expense_id=new.id;return new;end if;
 frequency:=new.intake_suggestions->>'recurrence';
 if new.status='approved' and frequency in('weekly','monthly') and new.intake_suggestions->>'recurrence_confirmed'='true' then
  insert into recurring_rules(entity_id,source_expense_id,frequency,next_due,created_by) values(new.entity_id,new.id,frequency,new.expense_date+case when frequency='weekly' then interval '7 days' else interval '1 month' end,new.submitted_by) on conflict(source_expense_id) do nothing;
 end if;
 return new;
end $$;
create trigger capture_confirmed_recurrence after insert or update on expenses for each row execute function capture_confirmed_recurrence();
create or replace function public.set_recurring_active(rule_id uuid,is_active boolean) returns void language plpgsql security definer set search_path=public as $$
begin update recurring_rules set active=is_active where id=rule_id and is_entity_admin(entity_id);if not found then raise exception 'Admin access required';end if;end $$;
create or replace function public.record_recurring_due(rule_id uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare rule recurring_rules; source expenses; result jsonb;
begin
 select * into rule from recurring_rules where id=rule_id for update;
 if not found or not rule.active or not can_record(rule.entity_id) then raise exception 'Recurring expense unavailable';end if;
 if rule.next_due>(now() at time zone 'Asia/Kolkata')::date then raise exception 'This expense is not due yet';end if;
 select * into source from expenses where id=rule.source_expense_id;
 result:=submit_expense_batch(rule.entity_id,gen_random_uuid(),jsonb_build_array(jsonb_build_object('merchant',source.merchant,'amount_minor',source.amount_minor,'currency',source.currency,'category',source.category,'expense_date',rule.next_due,'payer_user_id',source.payer_user_id,'payment_source',source.payment_source)));
 update recurring_rules set next_due=rule.next_due+case when rule.frequency='weekly' then interval '7 days' else interval '1 month' end where id=rule.id;
 return result;
end $$;
-- New functions receive the same explicit access as previous migrations.
revoke execute on function public.attach_receipt(uuid,uuid[]),public.expense_receipt_assets(uuid),public.can_record(uuid),public.set_recurring_active(uuid,boolean),public.record_recurring_due(uuid) from public,anon;
grant execute on function public.attach_receipt(uuid,uuid[]),public.expense_receipt_assets(uuid),public.can_record(uuid),public.set_recurring_active(uuid,boolean),public.record_recurring_due(uuid) to authenticated;
