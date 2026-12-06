begin;
do $$
declare space uuid; owner_id uuid; member_id uuid; expense uuid; rejected boolean:=false; balance bigint; state text;
begin
 select e.id,e.created_by into space,owner_id from entities e where name='Home expenses' limit 1;
 select user_id into member_id from entity_members where entity_id=space and role='member' limit 1;
 if space is null or member_id is null then raise exception 'Local fixtures missing'; end if;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform add_shared_funds(space,100000,'TEST: shared-fund validation, rolled back');
 insert into expenses(entity_id,submitted_by,merchant,amount_minor,category,expense_date,payer_user_id,allocation_type,payment_source)
 values(space,owner_id,'TEST fund expense',25000,'Other',current_date,owner_id,'family_budget','shared_fund') returning id into expense;
 select sum(amount_minor) into balance from space_fund_entries where entity_id=space;
 if balance<>75000 then raise exception 'Fund debit incorrect'; end if;
 begin
  insert into expenses(entity_id,submitted_by,merchant,amount_minor,category,payer_user_id,allocation_type,payment_source)
  values(space,owner_id,'TEST overspend',100000,'Other',owner_id,'family_budget','shared_fund');
 exception when others then
  if sqlerrm not like 'Not enough shared funds%' then raise; end if;
  rejected:=true;
 end;
 if not rejected then raise exception 'Overspend accepted'; end if;
 perform set_config('request.jwt.claim.sub',member_id::text,true);
 insert into expenses(entity_id,submitted_by,merchant,amount_minor,category,payer_user_id,allocation_type,payment_source,status)
 values(space,member_id,'TEST member submission',10000,'Other',member_id,'family_budget','shared_fund','approved') returning status into state;
 if state<>'pending' then raise exception 'Member bypassed approval'; end if;
 select sum(amount_minor) into balance from space_fund_entries where entity_id=space;
 if balance<>75000 then raise exception 'Pending expense reduced funds'; end if;
 raise notice 'PASS: admin debit, insufficient-funds rollback, member approval guard, pending balance';
end $$;
rollback;
