drop function public.expense_period_total(uuid,date,date,text);
create function public.expense_period_total(target_entity uuid,start_date date,end_date date,expense_category text default null,payer_user uuid default null) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare total bigint; entries int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied';end if;
 select coalesce(sum(amount_minor),0),count(*) into total,entries from expenses where entity_id=target_entity and status='approved' and currency='INR' and expense_date between start_date and end_date and (expense_category is null or category=expense_category) and (payer_user is null or payer_user_id=payer_user);
 return jsonb_build_object('amount_minor',total,'count',entries);
end $$;
revoke execute on function public.expense_period_total(uuid,date,date,text,uuid) from public,anon;
grant execute on function public.expense_period_total(uuid,date,date,text,uuid) to authenticated;
