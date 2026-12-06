-- Space details are editable only by an owner/admin, through an audited RPC.
create or replace function public.update_space_details(target_entity uuid, space_name text, space_kind text, space_goal text)
returns void language plpgsql security definer set search_path=public as $$
declare previous entities; clean_name text:=trim(space_name); clean_goal text:=trim(coalesce(space_goal,''));
begin
 if not is_entity_admin(target_entity) then raise exception 'Admin access required'; end if;
 if clean_name is null or length(clean_name) not between 1 and 120 then raise exception 'Space name must be 1–120 characters'; end if;
 if space_kind is null or space_kind not in ('personal','household','company','team') then raise exception 'Choose a valid space type'; end if;
 if length(clean_goal)>300 then raise exception 'Goal must be 300 characters or fewer'; end if;
 select * into previous from entities where id=target_entity for update;
 if not found then raise exception 'Space not found'; end if;
 if previous.name=clean_name and previous.kind=space_kind and coalesce(previous.goal,'')=clean_goal then return; end if;
 update entities set name=clean_name,kind=space_kind,goal=clean_goal where id=target_entity;
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(target_entity,auth.uid(),'space.updated','space',target_entity,jsonb_build_object('before',jsonb_build_object('name',previous.name,'kind',previous.kind,'goal',previous.goal),'after',jsonb_build_object('name',clean_name,'kind',space_kind,'goal',clean_goal)));
end $$;
revoke all on function public.update_space_details(uuid,text,text,text) from public,anon;
grant execute on function public.update_space_details(uuid,text,text,text) to authenticated;
