-- A mixed receipt remains one expense; allocate bill-wide adjustments in minor units.
create function public.receipt_category_parts(target_amount bigint,primary_category text,details jsonb) returns table(category text,amount_minor bigint)
language plpgsql immutable set search_path=public as $$
declare items jsonb:=details->'line_items'; fallback text:=coalesce(primary_category,'Other');
begin
 if jsonb_typeof(items) is distinct from 'array' then return query select fallback,target_amount; return; end if;
 if jsonb_array_length(items)=0 or jsonb_array_length(items)>100 then return query select fallback,target_amount; return; end if;
 if exists(select 1 from jsonb_array_elements(items) i where case when jsonb_typeof(i->'amount')='number' then round((i->>'amount')::numeric*100)<=0 else true end) then
  if (select count(distinct coalesce(nullif(i->>'category',''),fallback)) from jsonb_array_elements(items) i)>1 then fallback:='Other';end if;
  return query select fallback,target_amount;return;
 end if;
 return query with weights as (
  select coalesce(nullif(i->>'category',''),fallback) as cat,sum(round((i->>'amount')::numeric*100)) as weight from jsonb_array_elements(items) i group by 1
 ), shares as (
  select cat,floor(weight*target_amount/sum(weight) over()) as base,mod(weight*target_amount,sum(weight) over()) as remainder from weights
 ), ranked as (
  select *,row_number() over(order by remainder desc,cat collate "C") as rank,target_amount-sum(base) over() as spare from shares
 ) select cat,(base+case when rank<=spare then 1 else 0 end)::bigint from ranked where base+case when rank<=spare then 1 else 0 end>0 order by cat collate "C";
end $$;

create or replace function public.expense_context_total(target_entity uuid,start_date date,end_date date,expense_category text default null,payer_user uuid default null,context_query text default null) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare total bigint; entries int;
begin
 if not is_entity_member(target_entity) then raise exception 'Space access denied'; end if;
 if length(coalesce(context_query,''))>160 then raise exception 'Search is too long'; end if;
 select coalesce(sum(part.amount_minor),0),count(distinct e.id) into total,entries from expenses e
 cross join lateral receipt_category_parts(e.amount_minor,e.category,e.intake_suggestions) part
 where e.entity_id=target_entity and e.status='approved' and e.currency='INR' and e.expense_date between start_date and end_date
 and (expense_category is null or part.category=expense_category) and (payer_user is null or e.payer_user_id=payer_user)
 and (nullif(trim(context_query),'') is null or to_tsvector('english',concat_ws(' ',e.merchant,e.intake_suggestions->>'subcategory',e.intake_suggestions->>'merchant_name')) @@ websearch_to_tsquery('english',context_query));
 return jsonb_build_object('amount_minor',total,'count',entries);
end $$;
revoke execute on function public.receipt_category_parts(bigint,text,jsonb) from public,anon;
grant execute on function public.receipt_category_parts(bigint,text,jsonb) to authenticated;
