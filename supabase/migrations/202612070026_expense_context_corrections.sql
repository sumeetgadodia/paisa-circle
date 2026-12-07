create function public.correct_expense_context(expense_id uuid,batch_key uuid,description text,amount_minor bigint,expense_date date,category text,payer_user uuid,payment_source text,details jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare original expenses; cached expense_batches; replacement uuid; changes jsonb;
begin
 select * into original from expenses where id=expense_id;
 if not found or not is_entity_member(original.entity_id) then raise exception 'Expense access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(original.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=original.entity_id and b.batch_key=correct_expense_context.batch_key;
 if found then
  if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user'; end if;
  if not (cached.result ? 'id') then raise exception 'Batch belongs to another action'; end if;
  return (cached.result->>'id')::uuid;
 end if;
 if details is null or jsonb_typeof(details)<>'object' or length(details::text)>30000 then raise exception 'Invalid expense context'; end if;
 if details ? 'line_items' and (jsonb_typeof(details->'line_items')<>'array' or jsonb_array_length(details->'line_items')>100) then raise exception 'Invalid receipt items'; end if;
 -- Whitelist context fields; clients cannot change audit/recurrence flags.
 changes=jsonb_build_object('subcategory',left(details->>'subcategory',80),'merchant_name',left(details->>'merchant_name',160),'note',left(details->>'note',600),'line_items',coalesce(details->'line_items','[]'::jsonb));
 replacement=correct_expense_payment(expense_id,batch_key,description,amount_minor,expense_date,category,payer_user,payment_source);
 update expenses e set intake_suggestions=e.intake_suggestions||changes,updated_at=now() where e.id=replacement;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(original.entity_id,auth.uid(),'expense.context_corrected','expense',replacement,jsonb_build_object('original',original.id,'previous',original.intake_suggestions,'updated',changes));
 return replacement;
end $$;
revoke execute on function public.correct_expense_context(uuid,uuid,text,bigint,date,text,uuid,text,jsonb) from public,anon;
grant execute on function public.correct_expense_context(uuid,uuid,text,bigint,date,text,uuid,text,jsonb) to authenticated;
