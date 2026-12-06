create or replace function public.correct_expense_payment(expense_id uuid,batch_key uuid,description text,amount_minor bigint,expense_date date,category text,payer_user uuid,payment_source text) returns uuid language plpgsql security definer set search_path=public as $$
declare row expenses; cached expense_batches; replacement uuid;
begin
 select * into row from expenses where id=expense_id;
 if not found or not is_entity_member(row.entity_id) then raise exception 'Expense access denied';end if;
 perform pg_advisory_xact_lock(hashtext(row.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=row.entity_id and b.batch_key=correct_expense_payment.batch_key;
 if found then if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user';end if;return (cached.result->>'id')::uuid;end if;
 if amount_minor<=0 or expense_date is null or length(trim(description))=0 or payment_source not in('member','shared_fund','advance') then raise exception 'Valid description, amount, date and payment source required';end if;
 if not exists(select 1 from entity_members where entity_id=row.entity_id and user_id=payer_user) then raise exception 'Payer must belong to this space';end if;
 if is_entity_admin(row.entity_id) then
  if row.status not in('pending','approved') then raise exception 'Expense is no longer active';end if;
  perform reverse_expense(row.id,'Corrected payment or details by admin');
  insert into expenses(entity_id,submitted_by,merchant,amount_minor,currency,category,expense_date,payer_user_id,allocation_type,payment_source,intake_suggestions)
  values(row.entity_id,auth.uid(),description,amount_minor,row.currency,category,expense_date,payer_user,row.allocation_type,payment_source,row.intake_suggestions||jsonb_build_object('corrects',row.id)) returning id into replacement;
  update receipt_assets set expense_id=replacement where receipt_assets.expense_id=row.id;
 elsif row.submitted_by=auth.uid() and row.status='pending' then
  update expenses e set merchant=description,amount_minor=correct_expense_payment.amount_minor,expense_date=correct_expense_payment.expense_date,category=correct_expense_payment.category,payer_user_id=payer_user,payment_source=correct_expense_payment.payment_source,updated_at=now() where id=row.id and status='pending';
  if not found then raise exception 'Expense has already been reviewed';end if;replacement:=row.id;
 else raise exception 'Ask an admin to correct an approved expense';end if;
 insert into expense_batches values(row.entity_id,batch_key,auth.uid(),jsonb_build_object('id',replacement));
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(row.entity_id,auth.uid(),'expense.corrected','expense',replacement,jsonb_build_object('original',row.id,'payment_source',payment_source));
 return replacement;
end $$;
create or replace function public.validate_expense_date() returns trigger language plpgsql set search_path=public as $$
begin
 if new.expense_date>(now() at time zone 'Asia/Kolkata')::date then raise exception 'Use today or a past date for an actual expense. Recurring reminders can plan future bills.';end if;
 return new;
end $$;
create trigger validate_expense_date before insert or update of expense_date on expenses for each row execute function validate_expense_date();
revoke execute on function public.correct_expense_payment(uuid,uuid,text,bigint,date,text,uuid,text) from public,anon;
grant execute on function public.correct_expense_payment(uuid,uuid,text,bigint,date,text,uuid,text) to authenticated;
