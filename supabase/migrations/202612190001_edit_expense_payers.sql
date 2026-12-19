-- A submitter may correct their own pending payment allocation. Admins keep the
-- existing reversal and replacement audit trail for approved expenses.
create or replace function public.correct_expense_contributions(expense_id uuid,batch_key uuid,contributions jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare original expenses; cached expense_batches; replacement uuid; can_admin boolean;
begin
 select * into original from expenses where id=expense_id;
 if not found or not is_entity_member(original.entity_id) then raise exception 'Expense access denied'; end if;
 can_admin:=is_entity_admin(original.entity_id);
 if not can_admin and not (original.submitted_by=auth.uid() and original.status='pending') then
  raise exception 'Only an admin can edit an approved expense';
 end if;
 perform pg_advisory_xact_lock(hashtext(original.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=original.entity_id and b.batch_key=correct_expense_contributions.batch_key;
 if found then
  if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user'; end if;
  if cached.result->>'contribution_expense' is distinct from expense_id::text then raise exception 'Batch belongs to another action'; end if;
  return (cached.result->>'id')::uuid;
 end if;
 select * into original from expenses where id=expense_id for update;
 if original.status not in ('approved','pending') or original.payment_source not in ('member','split') then
  raise exception 'Only active out-of-pocket expenses can be split';
 end if;
 if exists(select 1 from settlements s where s.expense_id=original.id) then
  raise exception 'An expense with a reimbursement cannot change payers';
 end if;
 if not can_admin and not (original.submitted_by=auth.uid() and original.status='pending') then
  raise exception 'Only an admin can edit an approved expense';
 end if;
 if can_admin then
  perform reverse_expense(original.id,'Corrected contributions');
  insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions,payer_contributions)
  values(original.entity_id,auth.uid(),original.merchant,original.amount_minor,original.currency,original.category,original.expense_date,
    original.payer_user_id,original.allocation_type,'split',original.intake_suggestions||jsonb_build_object('corrects',original.id),contributions)
  returning id into replacement;
  update receipt_assets set expense_id=replacement where receipt_assets.expense_id=original.id;
 else
  update expenses e set payment_source='split',payer_contributions=contributions,updated_at=now()
  where e.id=original.id and e.status='pending' returning id into replacement;
  if replacement is null then raise exception 'Expense has already been reviewed'; end if;
 end if;
 insert into expense_batches values(original.entity_id,batch_key,auth.uid(),jsonb_build_object('id',replacement,'contribution_expense',expense_id));
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(original.entity_id,auth.uid(),'expense.contributions_corrected','expense',replacement,jsonb_build_object('original',original.id));
 return replacement;
end $$;
revoke execute on function public.correct_expense_contributions(uuid,uuid,jsonb) from public,anon;
grant execute on function public.correct_expense_contributions(uuid,uuid,jsonb) to authenticated;
