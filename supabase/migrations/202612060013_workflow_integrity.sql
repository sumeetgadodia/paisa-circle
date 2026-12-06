create or replace function public.copy_corrected_receipts() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.intake_suggestions ? 'corrects' then
  insert into expense_receipts(expense_id,asset_id) select new.id,asset_id from expense_receipts where expense_id=(new.intake_suggestions->>'corrects')::uuid on conflict do nothing;
 end if;return new;
end $$;
create trigger copy_corrected_receipts after insert on expenses for each row execute function copy_corrected_receipts();
create or replace function public.protect_member_removal() returns trigger language plpgsql security definer set search_path=public as $$
declare balance bigint;
begin
 if old.role='owner' then raise exception 'The owner cannot be removed';end if;
 select coalesce(sum(amount_minor),0) into balance from member_advance_entries where entity_id=old.entity_id and user_id=old.user_id;
 if balance<>0 then raise exception 'Return the member advance before removing them';end if;
 return old;
end $$;
create trigger protect_member_removal before delete on entity_members for each row execute function protect_member_removal();
create or replace function public.return_advance(target_entity uuid,target_user uuid,amount_minor bigint,note text) returns void language plpgsql security definer set search_path=public as $$
declare available bigint;
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required';end if;
 if amount_minor<=0 or length(trim(note))=0 then raise exception 'Positive amount and note required';end if;
 perform 1 from entities where id=target_entity for update;
 select coalesce(sum(a.amount_minor),0) into available from member_advance_entries a where entity_id=target_entity and user_id=target_user;
 if available<amount_minor then raise exception 'Return exceeds the advance balance';end if;
 insert into member_advance_entries(entity_id,user_id,amount_minor,note,actor_user_id) values(target_entity,target_user,-amount_minor,note,auth.uid());
 insert into space_fund_entries(entity_id,amount_minor,note,actor_user_id) values(target_entity,amount_minor,'Returned advance: '||note,auth.uid());
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata) values(target_entity,auth.uid(),'advance.returned','user',target_user,jsonb_build_object('amount_minor',amount_minor));
end $$;
revoke execute on function public.return_advance(uuid,uuid,bigint,text) from public,anon;
grant execute on function public.return_advance(uuid,uuid,bigint,text) to authenticated;
revoke insert on public.entities from authenticated,anon;
