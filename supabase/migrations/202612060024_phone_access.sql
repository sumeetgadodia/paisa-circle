-- This lookup/rate limiter is server-only; clients never query account existence.
create table public.phone_access_limits (
 bucket_key text not null, window_start timestamptz not null,
 attempts integer not null default 1, primary key(bucket_key,window_start)
);
alter table public.phone_access_limits enable row level security;
revoke all on public.phone_access_limits from anon,authenticated;
create or replace function public.phone_access_route(phone_e164 text, client_address text)
returns jsonb language plpgsql security definer set search_path=public,extensions as $$
declare minute_start timestamptz:=date_trunc('minute',now()); phone_count integer; address_count integer; registered boolean;
begin
 if phone_e164 is null or phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Invalid mobile number'; end if;
 delete from phone_access_limits where window_start<now()-interval '1 day';
 insert into phone_access_limits(bucket_key,window_start) values('phone:'||encode(extensions.digest(phone_e164,'sha256'),'hex'),minute_start)
 on conflict(bucket_key,window_start) do update set attempts=phone_access_limits.attempts+1 returning attempts into phone_count;
 insert into phone_access_limits(bucket_key,window_start) values('address:'||encode(extensions.digest(coalesce(client_address,'unknown'),'sha256'),'hex'),minute_start)
 on conflict(bucket_key,window_start) do update set attempts=phone_access_limits.attempts+1 returning attempts into address_count;
 if phone_count>5 or address_count>30 then return jsonb_build_object('allowed',false); end if;
 select exists(select 1 from auth.users where phone=trim(leading '+' from phone_e164) or phone=phone_e164) into registered;
 return jsonb_build_object('allowed',true,'registered',registered);
end $$;
revoke all on function public.phone_access_route(text,text) from public,anon,authenticated;
grant execute on function public.phone_access_route(text,text) to service_role;
