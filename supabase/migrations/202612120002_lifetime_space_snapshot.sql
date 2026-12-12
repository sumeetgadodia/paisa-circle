-- A finite-space budget covers the complete ledger, including early deposits.
create or replace function public.space_snapshot(target_entity uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare budget jsonb; start_date date; finish_date date; total bigint; fund bigint; pending int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied';end if;
 budget:=current_budget(target_entity);
 if budget is not null then
  start_date:=(budget->>'month')::date;
  finish_date:=case when budget->>'frequency'='weekly' then start_date+interval '7 days' when budget->>'frequency'='monthly' then start_date+interval '1 month' else null end;
  select coalesce(sum(amount_minor),0) into total from expenses where entity_id=target_entity and status='approved' and allocation_type='family_budget' and currency='INR' and (budget->>'frequency'='lifetime' or expense_date>=start_date) and (finish_date is null or expense_date<finish_date);
 end if;
 select coalesce(sum(amount_minor),0) into fund from space_fund_entries where entity_id=target_entity;
 select count(*) into pending from expenses where entity_id=target_entity and status='pending';
 return jsonb_build_object('budget',budget,'spent_minor',coalesce(total,0),'fund_balance_minor',fund,'pending_count',pending);
end $$;
