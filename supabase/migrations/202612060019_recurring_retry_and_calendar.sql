create or replace function public.record_recurring_once(rule_id uuid,batch_key uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare rule recurring_rules; cached expense_batches; result jsonb;
begin
 select * into rule from recurring_rules where id=rule_id;
 if not found or not can_record(rule.entity_id) then raise exception 'Recurring expense unavailable';end if;
 perform pg_advisory_xact_lock(hashtext(rule.entity_id::text||batch_key::text));
 select * into cached from expense_batches b where b.entity_id=rule.entity_id and b.batch_key=record_recurring_once.batch_key;
 if found then if cached.submitted_by<>auth.uid() then raise exception 'Request belongs to another user';end if;return cached.result;end if;
 result:=record_recurring_due(rule.id);
 insert into expense_batches values(rule.entity_id,batch_key,auth.uid(),result);
 return result;
end $$;
create or replace function public.member_advance_balances(target_entity uuid) returns table(user_id uuid,balance_minor bigint) language sql stable security definer set search_path=public as $$
 select m.user_id,coalesce(sum(a.amount_minor),0)::bigint from entity_members m left join member_advance_entries a on a.entity_id=m.entity_id and a.user_id=m.user_id where m.entity_id=target_entity and is_entity_member(target_entity) group by m.user_id
$$;
do $$declare definition text;begin
 select pg_get_functiondef('public.record_recurring_due(uuid)'::regprocedure) into definition;
 execute replace(definition,$old$rule.next_due+case when rule.frequency='weekly' then interval '7 days' else interval '1 month' end$old$,$new$case when rule.frequency='weekly' then rule.next_due+7 else (date_trunc('month',rule.next_due)+interval '1 month')::date+least(extract(day from source.expense_date)::int,extract(day from date_trunc('month',rule.next_due)+interval '2 months - 1 day')::int)-1 end$new$);
 select pg_get_functiondef('public.capture_confirmed_recurrence()'::regprocedure) into definition;
 execute replace(definition,'on conflict(source_expense_id) do nothing','on conflict(source_expense_id) do update set active=true,next_due=case when recurring_rules.frequency<>excluded.frequency then excluded.next_due else recurring_rules.next_due end,frequency=excluded.frequency');
end $$;
revoke execute on function public.record_recurring_once(uuid,uuid),public.member_advance_balances(uuid) from public,anon;
grant execute on function public.record_recurring_once(uuid,uuid),public.member_advance_balances(uuid) to authenticated;
