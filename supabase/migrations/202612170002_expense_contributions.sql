-- Contributions describe money already paid by several members on one expense.
alter table public.expenses add column payer_contributions jsonb;
alter table public.expenses drop constraint expenses_payment_source_check;
alter table public.expenses add constraint expenses_payment_source_check
  check (payment_source in ('member','shared_fund','advance','split'));

create function public.validate_expense_contributions() returns trigger
language plpgsql security definer set search_path=public as $$
declare item jsonb; contributor uuid; amount bigint; total numeric:=0; members uuid[]:='{}'; original_id uuid;
begin
  if tg_op='INSERT' and new.intake_suggestions ? 'corrects' then
    original_id:=(new.intake_suggestions->>'corrects')::uuid;
    if new.payment_source<>'split' and exists(
      select 1 from expenses e where e.id=original_id and e.entity_id=new.entity_id and e.payment_source='split'
    ) then raise exception 'Use Edit contributions for this expense'; end if;
  end if;
  if new.payment_source<>'split' then
    if new.payer_contributions is not null then raise exception 'Contributions require multiple payers'; end if;
    return new;
  end if;
  if coalesce(new.intake_suggestions->>'recurrence_confirmed','false')='true' then
    raise exception 'Record each multi-payer expense with its actual contributions';
  end if;
  if tg_op='UPDATE' then
    if old.status in ('approved','voided') and new.payer_contributions is distinct from old.payer_contributions then
      raise exception 'Correct a saved contribution through Edit contributions';
    end if;
    if row(new.entity_id,new.amount_minor,new.payer_user_id,new.payment_source,new.payer_contributions)
        is not distinct from row(old.entity_id,old.amount_minor,old.payer_user_id,old.payment_source,old.payer_contributions) then
      return new;
    end if;
  end if;
  if jsonb_typeof(new.payer_contributions) is distinct from 'array' then
    raise exception 'Choose at least two payers';
  end if;
  if jsonb_array_length(new.payer_contributions) not between 2 and 20 then
    raise exception 'Choose between two and twenty payers';
  end if;
  for item in select value from jsonb_array_elements(new.payer_contributions) loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'user_id') is distinct from 'string'
      or jsonb_typeof(item->'amount_minor') is distinct from 'number'
      or (item->>'amount_minor') !~ '^[1-9][0-9]*$' then
      raise exception 'Each payer needs a positive amount';
    end if;
    contributor:=(item->>'user_id')::uuid;
    amount:=(item->>'amount_minor')::bigint;
    if contributor=any(members) then raise exception 'Choose each payer once'; end if;
    if not exists(select 1 from entity_members m where m.entity_id=new.entity_id and m.user_id=contributor) then
      raise exception 'Each payer must belong to this space';
    end if;
    members:=array_append(members,contributor);
    total:=total+amount;
  end loop;
  if total is distinct from new.amount_minor::numeric then
    raise exception 'Contributions must add up to the expense total';
  end if;
  -- The legacy payer reference stays populated for existing clients and constraints.
  new.payer_user_id:=members[1];
  return new;
end $$;
create trigger contribution_payment before insert or update on public.expenses
for each row execute function public.validate_expense_contributions();
revoke execute on function public.validate_expense_contributions() from public,anon,authenticated;

create or replace function public.submit_expense_batch(target_entity uuid,batch_key uuid,items jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare item jsonb; saved expenses; result jsonb:='[]'::jsonb; cached expense_batches;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(target_entity::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=target_entity and b.batch_key=submit_expense_batch.batch_key;
 if found then
  if cached.submitted_by<>auth.uid() then raise exception 'Batch belongs to another user'; end if;
  if jsonb_typeof(cached.result)<>'array' then raise exception 'Batch belongs to another action'; end if;
  return cached.result;
 end if;
 if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 30 then raise exception 'Submit between 1 and 30 expenses'; end if;
 for item in select * from jsonb_array_elements(items) loop
  if coalesce(length(trim(item->>'merchant')),0)=0 or (item->>'amount_minor')::bigint<=0 then raise exception 'Description and positive amount required'; end if;
  if coalesce(item->>'currency','INR')<>'INR' then raise exception 'This release supports INR expenses'; end if;
  insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions,payer_contributions)
  values(target_entity,auth.uid(),left(item->>'merchant',160),(item->>'amount_minor')::bigint,'INR',coalesce(item->>'category','Other'),coalesce((item->>'expense_date')::date,current_date),(item->>'payer_user_id')::uuid,'family_budget',coalesce(item->>'payment_source','member'),coalesce(item->'intake_suggestions','{}'),nullif(item->'payer_contributions','null'::jsonb))
  returning * into saved;
  insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id) values(target_entity,auth.uid(),'expense.submitted','expense',saved.id);
  result:=result||jsonb_build_array(to_jsonb(saved));
 end loop;
 insert into expense_batches values(target_entity,batch_key,auth.uid(),result);
 return result;
end $$;

create function public.correct_expense_contributions(expense_id uuid,batch_key uuid,contributions jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare original expenses; cached expense_batches; replacement uuid;
begin
 select * into original from expenses where id=expense_id;
 if not found or not is_entity_admin(original.entity_id) then raise exception 'Admin access required'; end if;
 perform pg_advisory_xact_lock(hashtext(original.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=original.entity_id and b.batch_key=correct_expense_contributions.batch_key;
 if found then
  if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user'; end if;
  if cached.result->>'contribution_expense' is distinct from expense_id::text then raise exception 'Batch belongs to another action'; end if;
  return (cached.result->>'id')::uuid;
 end if;
 select * into original from expenses where id=expense_id for update;
 if original.status not in ('approved','pending') or original.payment_source<>'split' then raise exception 'Only active multi-payer expenses can be edited here'; end if;
 perform reverse_expense(original.id,'Corrected contributions');
 insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions,payer_contributions)
 values(original.entity_id,auth.uid(),original.merchant,original.amount_minor,original.currency,original.category,original.expense_date,
   original.payer_user_id,original.allocation_type,'split',original.intake_suggestions||jsonb_build_object('corrects',original.id),contributions)
 returning id into replacement;
 update receipt_assets set expense_id=replacement where receipt_assets.expense_id=original.id;
 insert into expense_batches values(original.entity_id,batch_key,auth.uid(),jsonb_build_object('id',replacement,'contribution_expense',expense_id));
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(original.entity_id,auth.uid(),'expense.contributions_corrected','expense',replacement,jsonb_build_object('original',original.id));
 return replacement;
end $$;
revoke execute on function public.correct_expense_contributions(uuid,uuid,jsonb) from public,anon;
grant execute on function public.correct_expense_contributions(uuid,uuid,jsonb) to authenticated;

create or replace function public.expense_context_total(target_entity uuid,start_date date,end_date date,expense_category text default null,payer_user uuid default null,context_query text default null) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare total bigint; entries int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 if length(coalesce(context_query,''))>160 then raise exception 'Search is too long'; end if;
 select coalesce(sum(part.amount_minor),0),count(distinct e.id) into total,entries from expenses e
 cross join lateral (
  select case when payer_user is null or e.payment_source<>'split' then e.amount_minor
    else (select (entry->>'amount_minor')::bigint from jsonb_array_elements(e.payer_contributions) entry
      where entry->>'user_id'=payer_user::text) end as amount
 ) payment
 cross join lateral receipt_category_parts(payment.amount,e.category,e.intake_suggestions) part
 where e.entity_id=target_entity and e.status='approved' and e.currency='INR' and e.expense_date between start_date and end_date
 and payment.amount>0 and (payer_user is null or e.payment_source='split' or e.payer_user_id=payer_user)
 and (expense_category is null or part.category=expense_category)
 and (nullif(trim(context_query),'') is null or to_tsvector('english',concat_ws(' ',e.merchant,e.intake_suggestions->>'subcategory',e.intake_suggestions->>'merchant_name')) @@ websearch_to_tsquery('english',context_query));
 return jsonb_build_object('amount_minor',total,'count',entries);
end $$;
