create or replace function public.confirm_expense_recurrence(expense_id uuid,frequency text) returns void language plpgsql security definer set search_path=public as $$
declare row expenses;
begin
 select * into row from expenses where id=expense_id for update;
 if not found or not is_entity_member(row.entity_id) or (row.submitted_by<>auth.uid() and not is_entity_admin(row.entity_id)) then raise exception 'Expense access denied';end if;
 if row.status not in('pending','approved') then raise exception 'This expense is no longer active';end if;
 if frequency is not null and frequency not in('weekly','monthly') then raise exception 'Choose weekly, monthly or one-off';end if;
 update expenses set intake_suggestions=intake_suggestions||jsonb_build_object('recurrence',frequency,'recurrence_confirmed',frequency is not null) where id=row.id;
 if frequency is null then update recurring_rules set active=false where source_expense_id=row.id;end if;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(row.entity_id,auth.uid(),'recurrence.confirmed','expense',row.id,jsonb_build_object('frequency',frequency));
end $$;
create or replace function public.undo_expense_batch(expense_ids uuid[]) returns void language plpgsql security definer set search_path=public as $$
declare row expenses; eid uuid;
begin
 foreach eid in array expense_ids loop
  select * into row from expenses where id=eid for update;
  if not found or not is_entity_member(row.entity_id) or not (is_entity_admin(row.entity_id) or (row.submitted_by=auth.uid() and row.status='pending')) then raise exception 'Only an admin can reverse an approved expense';end if;
  if row.status='voided' then continue;end if;
  update expenses set status='voided',updated_at=now() where id=eid;
  insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(row.entity_id,auth.uid(),'expense.reversed','expense',eid,'{"reason":"User requested undo in chat"}');
 end loop;
end $$;
create or replace function public.correct_expense_once(expense_id uuid,batch_key uuid,description text,amount_minor bigint,expense_date date,category text) returns uuid language plpgsql security definer set search_path=public as $$
declare row expenses; cached expense_batches; replacement uuid;
begin
 select * into row from expenses where id=expense_id;
 if not found or not is_entity_member(row.entity_id) then raise exception 'Expense access denied';end if;
 perform pg_advisory_xact_lock(hashtext(row.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=row.entity_id and b.batch_key=correct_expense_once.batch_key;
 if found then if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user';end if;return (cached.result->>'id')::uuid;end if;
 if amount_minor<=0 or expense_date is null or length(trim(description))=0 then raise exception 'Description, positive amount and date required';end if;
 if is_entity_admin(row.entity_id) then replacement:=correct_expense(row.id,description,amount_minor,expense_date,category);
 elsif row.submitted_by=auth.uid() and row.status='pending' then
  update expenses e set merchant=description,amount_minor=correct_expense_once.amount_minor,expense_date=correct_expense_once.expense_date,category=correct_expense_once.category,updated_at=now() where id=row.id and status='pending';
  if not found then raise exception 'The expense has already been reviewed';end if;
  replacement:=row.id;
  insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(row.entity_id,auth.uid(),'expense.corrected','expense',row.id);
 else raise exception 'Ask an admin to correct an approved expense';end if;
 insert into expense_batches values(row.entity_id,batch_key,auth.uid(),jsonb_build_object('id',replacement));
 return replacement;
end $$;
revoke execute on function public.confirm_expense_recurrence(uuid,text),public.undo_expense_batch(uuid[]),public.correct_expense_once(uuid,uuid,text,bigint,date,text) from public,anon;
grant execute on function public.confirm_expense_recurrence(uuid,text),public.undo_expense_batch(uuid[]),public.correct_expense_once(uuid,uuid,text,bigint,date,text) to authenticated;
