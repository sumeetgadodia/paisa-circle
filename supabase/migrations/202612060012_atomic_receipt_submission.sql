create or replace function public.submit_with_receipt(target_entity uuid,batch_key uuid,items jsonb,receipt_id uuid default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare result jsonb; ids uuid[];
begin
 result:=submit_expense_batch(target_entity,batch_key,items);
 if receipt_id is not null then
  select array_agg((e->>'id')::uuid) into ids from jsonb_array_elements(result) e;
  perform attach_receipt(receipt_id,ids);
 end if;
 return result;
end $$;
revoke execute on function public.submit_with_receipt(uuid,uuid,jsonb,uuid) from public,anon;
grant execute on function public.submit_with_receipt(uuid,uuid,jsonb,uuid) to authenticated;
