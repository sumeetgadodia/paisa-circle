-- Run on a local database after migrations. All fixtures are rolled back.
begin;
do $test$
declare
  owner_id uuid:=gen_random_uuid();
  partner_id uuid:=gen_random_uuid();
  stranger_id uuid:=gen_random_uuid();
  space_id uuid;
  expense_id uuid;
  corrected_id uuid;
  receipt_id uuid;
  submit_key uuid:=gen_random_uuid();
  correction_key uuid:=gen_random_uuid();
  pending_id uuid;
  pending_key uuid:=gen_random_uuid();
  single_id uuid;
  split_id uuid;
  original jsonb;
  edited jsonb;
  payload jsonb;
  result jsonb;
  failure text;
  today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
  insert into auth.users(id,email) values(owner_id,owner_id||'@example.test'),(partner_id,partner_id||'@example.test'),(stranger_id,stranger_id||'@example.test');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  space_id:=public.create_entity('Synthetic domain project','personal');
  insert into public.entity_members(entity_id,user_id,role) values(space_id,partner_id,'member');
  insert into receipt_assets(entity_id,storage_path,content_type,byte_size,created_by) values(space_id,space_id||'/'||owner_id||'/fixture','image/png',30,owner_id) returning id into receipt_id;
  original:=jsonb_build_array(jsonb_build_object('user_id',owner_id,'amount_minor',1250000),
    jsonb_build_object('user_id',partner_id,'amount_minor',750000));
  edited:=jsonb_build_array(jsonb_build_object('user_id',owner_id,'amount_minor',1000025),
    jsonb_build_object('user_id',partner_id,'amount_minor',999975));
  payload:=jsonb_build_object('merchant','Synthetic domain','amount_minor',2000000,'expense_date',today,
    'category','Business','payer_user_id',owner_id,'payment_source','split','payer_contributions',original);
  result:=public.submit_with_receipt(space_id,submit_key,jsonb_build_array(payload),receipt_id);
  expense_id:=(result->0->>'id')::uuid;
  if jsonb_array_length(result)<>1 or result->0->>'status'<>'approved' or result->0->'payer_contributions'<>original then
    raise exception 'Expected one approved expense with the exact contribution amounts';
  end if;
  if public.submit_with_receipt(space_id,submit_key,jsonb_build_array(payload),receipt_id)<>result then
    raise exception 'Retry changed the expense';
  end if;
  result:=public.expense_context_total(space_id,today,today,'Business',partner_id,null);
  if result->>'amount_minor'<>'750000' or result->>'count'<>'1' then raise exception 'Payer total is incorrect: %',result; end if;
  result:=public.expense_context_total(space_id,today,today,null,null,null);
  if result->>'amount_minor'<>'2000000' or result->>'count'<>'1' then raise exception 'Space expense double counted: %',result; end if;
  begin
    perform public.submit_expense_batch(space_id,gen_random_uuid(),jsonb_build_array(payload||jsonb_build_object(
      'payer_contributions',jsonb_build_array(original->0,jsonb_build_object('user_id',stranger_id,'amount_minor',750000)))));
    raise exception 'Outsider contribution accepted';
  exception when raise_exception then
    if sqlerrm<>'Each payer must belong to this space' then raise; end if;
  end;
  begin
    perform public.submit_expense_batch(space_id,gen_random_uuid(),jsonb_build_array(payload||jsonb_build_object(
      'payer_contributions',jsonb_build_array(original->0,jsonb_build_object('user_id',partner_id,'amount_minor',749999)))));
    raise exception 'Inexact sum accepted';
  exception when raise_exception then
    if sqlerrm<>'Contributions must add up to the expense total' then raise; end if;
  end;
  begin
    perform public.reimburse_expense(expense_id);
    raise exception 'Single-payer reimbursement accepted';
  exception when raise_exception then
    if sqlerrm<>'Only approved out-of-pocket expenses can be reimbursed' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub',partner_id::text,true);
  begin
    perform public.correct_expense_contributions(expense_id,gen_random_uuid(),edited);
    raise exception 'Non-admin edit accepted';
  exception when raise_exception then
    if sqlerrm<>'Only an admin can edit an approved expense' then raise; end if;
  end;
  result:=public.submit_expense_batch(space_id,gen_random_uuid(),jsonb_build_array(jsonb_build_object(
    'merchant','Pending shared cost','amount_minor',100000,'expense_date',today,
    'category','Business','payer_user_id',partner_id,'payment_source','member')));
  pending_id:=(result->0->>'id')::uuid;
  if result->0->>'status'<>'pending' then raise exception 'Member expense should await admin review'; end if;
  edited:=jsonb_build_array(jsonb_build_object('user_id',partner_id,'amount_minor',60025),
    jsonb_build_object('user_id',owner_id,'amount_minor',39975));
  corrected_id:=public.correct_expense_contributions(pending_id,pending_key,edited);
  if corrected_id<>pending_id
    or public.correct_expense_contributions(pending_id,pending_key,edited)<>pending_id
    or not exists(select 1 from expenses e where e.id=pending_id and e.status='pending'
      and e.payment_source='split' and e.payer_contributions=edited) then
    raise exception 'Submitter could not split their pending expense idempotently: result %, expected %, match %',
      corrected_id,pending_id,(select e.payer_contributions=edited from expenses e where e.id=pending_id);
  end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  edited:=jsonb_build_array(jsonb_build_object('user_id',owner_id,'amount_minor',1000025),
    jsonb_build_object('user_id',partner_id,'amount_minor',999975));
  result:=public.submit_expense_batch(space_id,gen_random_uuid(),jsonb_build_array(jsonb_build_object(
    'merchant','Approved single payer','amount_minor',2000000,'expense_date',today,
    'category','Business','payer_user_id',owner_id,'payment_source','member')));
  single_id:=(result->0->>'id')::uuid;
  split_id:=public.correct_expense_contributions(single_id,gen_random_uuid(),edited);
  if split_id=single_id
    or not exists(select 1 from expenses e where e.id=single_id and e.status='voided')
    or not exists(select 1 from expenses e where e.id=split_id and e.status='approved'
      and e.payment_source='split' and e.payer_contributions=edited) then
    raise exception 'Admin could not convert a saved single-payer expense';
  end if;
  corrected_id:=public.correct_expense_contributions(expense_id,correction_key,edited);
  if corrected_id=expense_id or public.correct_expense_contributions(expense_id,correction_key,edited)<>corrected_id
    or not exists(select 1 from expenses e where e.id=expense_id and e.status='voided')
    or not exists(select 1 from expenses e where e.id=corrected_id and e.payer_contributions=edited and e.status='approved')
    or not exists(select 1 from public.expense_receipt_assets(corrected_id)) then
    raise exception 'Correction failed to preserve audit history, receipt links or the exact split';
  end if;
  perform public.undo_expense_batch(array[corrected_id,split_id]);
  result:=public.expense_context_total(space_id,today,today,null,null,null);
  if result->>'amount_minor'<>'0' then raise exception 'Undo left an amount in the ledger'; end if;
end $test$;
rollback;
