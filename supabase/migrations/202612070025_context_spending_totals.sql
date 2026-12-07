-- Purpose and seller searches remain inside the same tenant/payer/date scope as category totals.
create function public.expense_context_total(target_entity uuid,start_date date,end_date date,expense_category text default null,payer_user uuid default null,context_query text default null) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare total bigint; entries int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 if length(coalesce(context_query,''))>160 then raise exception 'Search is too long'; end if;
 select coalesce(sum(e.amount_minor),0),count(*) into total,entries from expenses e
 where e.entity_id=target_entity and e.status='approved' and e.currency='INR'
 and e.expense_date between start_date and end_date
 and (expense_category is null or e.category=expense_category)
 and (payer_user is null or e.payer_user_id=payer_user)
 and (nullif(trim(context_query),'') is null or
  to_tsvector('english',concat_ws(' ',e.merchant,e.intake_suggestions->>'subcategory',e.intake_suggestions->>'merchant_name')) @@ websearch_to_tsquery('english',context_query));
 return jsonb_build_object('amount_minor',total,'count',entries);
end $$;
revoke execute on function public.expense_context_total(uuid,date,date,text,uuid,text) from public,anon;
grant execute on function public.expense_context_total(uuid,date,date,text,uuid,text) to authenticated;
