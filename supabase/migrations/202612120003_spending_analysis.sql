-- Deterministic, explainable totals for chat and report views. Receipt categories
-- retain the same proportional allocation used everywhere else in the product.
create function public.spending_analysis(target_entity uuid,start_date date,end_date date,expense_categories text[] default null,excluded_queries text[] default '{}'::text[]) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare days int; total bigint; entries int; breakdown jsonb;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 if start_date is null or end_date is null or end_date<start_date or end_date-start_date>3660 then raise exception 'Invalid analysis period'; end if;
 if coalesce(cardinality(expense_categories),0)>16 or coalesce(cardinality(excluded_queries),0)>10 or exists(select 1 from unnest(coalesce(excluded_queries,'{}'::text[])) term where length(trim(term))>160) then raise exception 'Invalid analysis filter'; end if;
 days:=end_date-start_date+1;
 with matching as (
  select e.id,part.category,part.amount_minor from expenses e
  cross join lateral receipt_category_parts(e.amount_minor,e.category,e.intake_suggestions) part
  where e.entity_id=target_entity and e.status='approved' and e.currency='INR' and e.expense_date between start_date and end_date
   and (expense_categories is null or part.category=any(expense_categories))
   and not exists (
    select 1 from unnest(coalesce(excluded_queries,'{}'::text[])) term
    where length(trim(term))>0 and position(lower(trim(term)) in lower(concat_ws(' ',e.merchant,e.intake_suggestions->>'subcategory',e.intake_suggestions->>'merchant_name')))>0
   )
 ), grouped as (select category,sum(amount_minor)::bigint as amount_minor from matching group by category)
 select coalesce((select sum(amount_minor) from matching),0),coalesce((select count(distinct id) from matching),0),coalesce((select jsonb_agg(jsonb_build_object('category',category,'amount_minor',amount_minor,'daily_average_minor',round(amount_minor::numeric/days)::bigint) order by amount_minor desc,category) from grouped),'[]'::jsonb) into total,entries,breakdown;
 return jsonb_build_object('total_minor',total,'expense_count',entries,'days',days,'daily_average_minor',round(total::numeric/days)::bigint,'breakdown',breakdown);
end $$;
revoke execute on function public.spending_analysis(uuid,date,date,text[],text[]) from public,anon;
grant execute on function public.spending_analysis(uuid,date,date,text[],text[]) to authenticated;
