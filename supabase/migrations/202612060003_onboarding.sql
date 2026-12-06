alter table public.entities add column goal text;
create or replace function public.onboard_space(space_name text,space_kind text,space_goal text,invite_phones text[]) returns uuid language plpgsql security definer set search_path=public as $$
declare space uuid; phone text;
begin
 if auth.uid() is null then raise exception 'Sign in required'; end if;
 space:=public.create_entity(space_name,space_kind);
 update entities set goal=space_goal where id=space;
 foreach phone in array invite_phones loop
 if phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Invalid invitation phone number'; end if;
 insert into entity_invites(entity_id,phone_e164,invited_by,token_hash,expires_at) values(space,phone,auth.uid(),encode(gen_random_bytes(32),'hex'),now()+interval '7 days');
 end loop;
 return space;
end $$;
create or replace function public.accept_my_invites() returns integer language plpgsql security definer set search_path=public as $$
declare invitation record; total integer:=0; my_phone text;
begin
 select phone into my_phone from auth.users where id=auth.uid();
 if my_phone is null then raise exception 'Sign in required'; end if;
 for invitation in select * from entity_invites where ltrim(phone_e164,'+')=ltrim(my_phone,'+') and accepted_at is null and expires_at>now() for update loop
 insert into entity_members(entity_id,user_id,role) values(invitation.entity_id,auth.uid(),invitation.role) on conflict do nothing;
 update entity_invites set accepted_at=now() where id=invitation.id;
 total:=total+1;
 end loop;
 return total;
end $$;
alter view public.entity_expense_daily set (security_invoker=true);
alter view public.entity_expense_weekly set (security_invoker=true);
alter view public.entity_expense_monthly set (security_invoker=true);
