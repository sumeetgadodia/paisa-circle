revoke insert on public.expenses from authenticated,anon;
create or replace function public.space_snapshot(target_entity uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare budget jsonb; start date; finish date; total bigint; fund bigint; pending int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied';end if;
 budget:=current_budget(target_entity);
 if budget is not null then
  start:=(budget->>'month')::date;
  finish:=start+case when budget->>'frequency'='weekly' then interval '7 days' else interval '1 month' end;
  select coalesce(sum(amount_minor),0) into total from expenses where entity_id=target_entity and status='approved' and allocation_type='family_budget' and currency='INR' and expense_date>=start and expense_date<finish;
 end if;
 select coalesce(sum(amount_minor),0) into fund from space_fund_entries where entity_id=target_entity;
 select count(*) into pending from expenses where entity_id=target_entity and status='pending';
 return jsonb_build_object('budget',budget,'spent_minor',coalesce(total,0),'fund_balance_minor',fund,'pending_count',pending);
end $$;
revoke execute on function public.space_snapshot(uuid) from public,anon;
grant execute on function public.space_snapshot(uuid) to authenticated;
