-- Return a small list of approved transactions for Tara's largest/recent queries.
create function public.chat_transaction_review(
  target_entity uuid, start_date date, end_date date, expense_categories text[] default null,
  excluded_queries text[] default '{}', order_by_amount boolean default false, max_results integer default 5
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare result jsonb;
begin
  if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
  if start_date is null or end_date is null or end_date < start_date or end_date - start_date > 3660 then
    raise exception 'Invalid review period';
  end if;
  if max_results is null or max_results not between 1 and 10
    or coalesce(cardinality(expense_categories), 0) > 16
    or coalesce(cardinality(excluded_queries), 0) > 10 then
    raise exception 'Invalid review filter';
  end if;

  select coalesce(jsonb_agg(to_jsonb(match) order by
    case when order_by_amount then match.matched_minor end desc,
    match.expense_date desc, match.id), '[]'::jsonb)
  into result
  from (
    select e.id, e.merchant, e.expense_date, e.category,
      e.amount_minor, matching.matched_minor
    from expenses e
    cross join lateral (
      select sum(part.amount_minor)::bigint as matched_minor
      from receipt_category_parts(e.amount_minor, e.category, e.intake_suggestions) part
      where expense_categories is null or part.category = any(expense_categories)
    ) matching
    where e.entity_id = target_entity and e.status = 'approved' and e.currency = 'INR'
      and e.expense_date between start_date and end_date
      and matching.matched_minor > 0
      and not exists (
        select 1 from unnest(coalesce(excluded_queries, '{}'::text[])) term
        where length(trim(term)) between 1 and 160
          and position(lower(trim(term)) in lower(concat_ws(' ', e.merchant, e.intake_suggestions->>'subcategory', e.intake_suggestions->>'merchant_name'))) > 0
      )
    order by case when order_by_amount then matching.matched_minor end desc, e.expense_date desc, e.id
    limit max_results
  ) match;
  return result;
end $$;
revoke execute on function public.chat_transaction_review(uuid,date,date,text[],text[],boolean,integer) from public,anon;
grant execute on function public.chat_transaction_review(uuid,date,date,text[],text[],boolean,integer) to authenticated;
