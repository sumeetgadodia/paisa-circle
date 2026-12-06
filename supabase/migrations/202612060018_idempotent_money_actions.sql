create or replace function public.record_money_once(target_entity uuid,batch_key uuid,action text,target_user uuid,amount_minor bigint,note text) returns jsonb language plpgsql security definer set search_path=public as $$
declare cached expense_batches;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required';end if;
 perform pg_advisory_xact_lock(hashtext(target_entity::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=target_entity and b.batch_key=record_money_once.batch_key;
 if found then if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user';end if;return cached.result;end if;
 if action='record_funds' then perform add_shared_funds(target_entity,amount_minor,note);
 elsif action='give_advance' then perform give_advance(target_entity,target_user,amount_minor,note);
 elsif action='return_advance' then perform return_advance(target_entity,target_user,amount_minor,note);
 else raise exception 'Unsupported money action';end if;
 insert into expense_batches values(target_entity,batch_key,auth.uid(),'{"ok":true}');
 return '{"ok":true}'::jsonb;
end $$;
revoke execute on function public.record_money_once(uuid,uuid,text,uuid,bigint,text) from public,anon;
grant execute on function public.record_money_once(uuid,uuid,text,uuid,bigint,text) to authenticated;
-- An already-undone own pending entry should also tolerate a retry.
do $$declare definition text;begin
 select pg_get_functiondef('public.undo_expense_batch(uuid[])'::regprocedure) into definition;
 execute replace(definition,$find$row.status='pending'$find$,$replace$row.status in('pending','voided')$replace$);
end $$;
