create table public.space_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  entity_id uuid not null references public.entities(id) on delete cascade,
  kind text not null check (kind in ('expense_saved', 'approval_needed', 'expense_approved', 'expense_declined', 'message')),
  expense_id uuid references public.expenses(id) on delete cascade,
  post_id bigint references public.space_posts(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check ((kind = 'message' and post_id is not null and expense_id is null) or
         (kind <> 'message' and expense_id is not null and post_id is null)),
  unique nulls not distinct (recipient_id, kind, expense_id, post_id)
);
create index space_notifications_inbox on public.space_notifications (recipient_id, id desc);
create index space_notifications_unread on public.space_notifications (recipient_id, entity_id) where read_at is null;

create table public.space_notification_preferences (
  entity_id uuid not null references public.entities(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  muted boolean not null default false,
  primary key (entity_id, user_id)
);

create table public.notification_devices (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);
create index notification_devices_user on public.notification_devices (user_id);

create table public.notification_deliveries (
  notification_id bigint not null references public.space_notifications(id) on delete cascade,
  token text not null references public.notification_devices(token) on delete cascade,
  attempts integer not null default 0,
  lease_until timestamptz not null default now(),
  delivered_at timestamptz,
  primary key (notification_id, token)
);
create index notification_deliveries_pending on public.notification_deliveries (lease_until) where delivered_at is null;

alter table public.space_notifications enable row level security;
alter table public.space_notification_preferences enable row level security;
alter table public.notification_devices enable row level security;
alter table public.notification_deliveries enable row level security;
revoke all on public.space_notifications, public.space_notification_preferences,
  public.notification_devices, public.notification_deliveries from anon, authenticated;

create function public.queue_space_notification(space_id uuid, event_kind text, actor uuid, expense uuid, post bigint, submitter uuid default null)
returns void language sql security definer set search_path = '' as $$
  with inserted as (
    insert into public.space_notifications (recipient_id, entity_id, kind, expense_id, post_id)
    select m.user_id, m.entity_id, event_kind, expense, post
    from public.entity_members m
    where m.entity_id = space_id and m.user_id is distinct from actor
      and (event_kind <> 'approval_needed' or m.role in ('owner', 'admin'))
      and case when event_kind in ('expense_approved', 'expense_declined') then m.user_id = submitter
               when event_kind = 'expense_saved' then m.user_id is distinct from submitter
               else true end
    on conflict do nothing
    returning id, recipient_id
  )
  insert into public.notification_deliveries (notification_id, token, lease_until)
  select i.id, d.token, now() + case when event_kind = 'expense_saved' then interval '1 minute' else interval '0' end
  from inserted i
  join public.notification_devices d on d.user_id = i.recipient_id and d.platform = 'android'
  where event_kind <> 'message'
    and not exists (select 1 from public.space_notification_preferences p
                    where p.user_id = i.recipient_id and p.entity_id = space_id and p.muted);
$$;

create function public.notify_expense_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  expense public.expenses;
begin
  if new.action not in ('expense.submitted', 'expense.approved', 'expense.declined') then
    return new;
  end if;
  select * into expense from public.expenses e
    where e.id = new.entity_id and e.entity_id = new.scope_entity_id;
  if not found then return new; end if;

  if new.action = 'expense.submitted' and expense.status = 'pending' then
    perform public.queue_space_notification(expense.entity_id, 'approval_needed', expense.submitted_by, expense.id, null);
  elsif new.action = 'expense.submitted' and expense.status = 'approved' then
    perform public.queue_space_notification(expense.entity_id, 'expense_saved', expense.submitted_by, expense.id, null);
  elsif new.action = 'expense.approved' and expense.status = 'approved' then
    perform public.queue_space_notification(expense.entity_id, 'expense_approved', new.actor_user_id, expense.id, null, expense.submitted_by);
    perform public.queue_space_notification(expense.entity_id, 'expense_saved', new.actor_user_id, expense.id, null, expense.submitted_by);
  elsif new.action = 'expense.declined' and expense.status = 'declined' then
    perform public.queue_space_notification(expense.entity_id, 'expense_declined', new.actor_user_id, expense.id, null, expense.submitted_by);
  end if;
  return new;
end;
$$;
create trigger notify_expense_audit after insert on public.audit_logs
for each row execute function public.notify_expense_audit();

create function public.notify_shared_message() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.queue_space_notification(new.entity_id, 'message', new.sender_id, null, new.id);
  return new;
end;
$$;
create trigger notify_shared_message after insert on public.space_posts
for each row when (
  new.sent_at is not null and new.kind = 'question' and new.source_id like 'tara:%'
    and new.body <> 'Shared a receipt or document with Tara for review.'
)
execute function public.notify_shared_message();

create function public.my_space_notifications(before_id bigint default null)
returns table (id text, space_id uuid, space_name text, kind text, expense_id uuid, post_id text,
               created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select n.id::text, n.entity_id, e.name, n.kind, n.expense_id, n.post_id::text, n.created_at, n.read_at
  from public.space_notifications n
  join public.entity_members m on m.entity_id = n.entity_id and m.user_id = n.recipient_id
  join public.entities e on e.id = n.entity_id
  where n.recipient_id = auth.uid() and (before_id is null or n.id < before_id)
    and (n.kind <> 'approval_needed' or m.role in ('owner', 'admin'))
  order by n.id desc limit 40;
$$;

create function public.has_unread_space_notifications() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.space_notifications n
    join public.entity_members m on m.entity_id = n.entity_id and m.user_id = n.recipient_id
    where n.recipient_id = auth.uid() and n.read_at is null
      and (n.kind <> 'approval_needed' or m.role in ('owner', 'admin'))
  );
$$;

create function public.read_space_notification(notification bigint) returns void
language sql security definer set search_path = '' as $$
  update public.space_notifications n set read_at = now()
  where n.id = notification and n.recipient_id = auth.uid() and n.read_at is null
    and exists (select 1 from public.entity_members m where m.entity_id = n.entity_id and m.user_id = n.recipient_id
                and (n.kind <> 'approval_needed' or m.role in ('owner', 'admin')));
$$;

create function public.space_notification_muted(space_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.muted from public.space_notification_preferences p
    where p.entity_id = space_id and p.user_id = auth.uid() and public.is_entity_member(space_id)), false);
$$;

create function public.set_space_notification_muted(space_id uuid, mute boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_entity_member(space_id) then
    raise exception 'Space access denied.' using errcode = '42501';
  end if;
  insert into public.space_notification_preferences(entity_id, user_id, muted)
  values (space_id, auth.uid(), mute)
  on conflict (entity_id, user_id) do update set muted = excluded.muted;
  if mute then
    delete from public.notification_deliveries d using public.space_notifications n
    where d.notification_id = n.id and n.entity_id = space_id and n.recipient_id = auth.uid()
      and d.delivered_at is null;
  end if;
end;
$$;

create function public.register_notification_device(device_token text, device_platform text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or device_token is null or length(device_token) not between 16 and 4096
     or device_platform is null or device_platform not in ('android', 'ios') then
    raise exception 'Invalid notification device.' using errcode = '22023';
  end if;
  delete from public.notification_deliveries d using public.notification_devices device
  where d.token = device.token and device.token = device_token and device.user_id <> auth.uid();
  insert into public.notification_devices(token, user_id, platform)
  values (device_token, auth.uid(), device_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now()
  where (notification_devices.user_id, notification_devices.platform) is distinct from (excluded.user_id, excluded.platform);
end;
$$;

create function public.unregister_notification_device(device_token text) returns void
language sql security definer set search_path = '' as $$
  delete from public.notification_devices where token = device_token and user_id = auth.uid();
$$;

create function public.resolve_space_notification_target(space_id uuid, target_kind text, item_id text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare result text;
begin
  if not public.is_entity_member(space_id) then return null; end if;
  if target_kind = 'message' then
    select p.id::text into result from public.space_posts p
    where p.entity_id = space_id and p.id = item_id::bigint;
  else
    select e.status into result from public.expenses e
    where e.entity_id = space_id and e.id = item_id::uuid
      and case target_kind
        when 'expense' then e.status = 'approved'
        when 'approval' then public.is_entity_admin(space_id)
        when 'decision' then e.submitted_by = auth.uid() and e.status in ('approved', 'declined')
        else false
      end;
  end if;
  return result;
exception when invalid_text_representation or numeric_value_out_of_range then
  return null;
end;
$$;

create function public.claim_notification_deliveries()
returns table (notification_id text, token text, lease timestamptz, entity_id uuid, kind text, expense_id uuid, recipient_id uuid, device_updated_at timestamptz)
language sql security definer set search_path = '' as $$
  with ready as (
    select d.notification_id, d.token, n.entity_id, n.kind, n.expense_id, n.recipient_id, device.updated_at
    from public.notification_deliveries d
    join public.space_notifications n on n.id = d.notification_id
    join public.notification_devices device on device.token = d.token and device.user_id = n.recipient_id
    join public.entity_members m on m.entity_id = n.entity_id and m.user_id = n.recipient_id
    join public.expenses e on e.id = n.expense_id and e.entity_id = n.entity_id
    where d.delivered_at is null and d.lease_until <= now() and d.attempts < 6
      and n.created_at > now() - interval '2 days' and n.read_at is null and device.platform = 'android'
      and not exists (select 1 from public.space_notification_preferences p
                      where p.entity_id = n.entity_id and p.user_id = n.recipient_id and p.muted)
      and case n.kind
        when 'approval_needed' then m.role in ('owner', 'admin') and e.status = 'pending'
        when 'expense_saved' then e.status = 'approved'
        when 'expense_approved' then e.status = 'approved'
        when 'expense_declined' then e.status = 'declined'
        else false
      end
    order by d.lease_until, d.notification_id
    limit 50
    for update of d skip locked
  )
  update public.notification_deliveries d
  set attempts = d.attempts + 1, lease_until = now() + make_interval(secs => (60 * power(2, d.attempts))::int)
  from ready r where d.notification_id = r.notification_id and d.token = r.token
  returning d.notification_id::text, d.token, d.lease_until, r.entity_id, r.kind, r.expense_id, r.recipient_id, r.updated_at;
$$;

create function public.finish_notification_delivery(notification bigint, device_token text, expected_lease timestamptz, device_version timestamptz, result text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if result = 'invalid_token' then
    delete from public.notification_devices device where device.token = device_token
      and exists (select 1 from public.notification_deliveries d where d.token = device.token
                  and d.notification_id = notification and d.lease_until = expected_lease
                  and device.updated_at = device_version);
  elsif result in ('sent', 'terminal') then
    update public.notification_deliveries set delivered_at = now()
      where notification_id = notification and token = device_token and lease_until = expected_lease;
  end if;
end;
$$;

revoke execute on function public.queue_space_notification(uuid,text,uuid,uuid,bigint,uuid),
  public.notify_expense_audit(), public.notify_shared_message(),
  public.claim_notification_deliveries(), public.finish_notification_delivery(bigint,text,timestamptz,timestamptz,text)
  from public, anon, authenticated;
grant execute on function public.claim_notification_deliveries(),
  public.finish_notification_delivery(bigint,text,timestamptz,timestamptz,text) to service_role;

revoke execute on function public.my_space_notifications(bigint), public.has_unread_space_notifications(), public.read_space_notification(bigint),
  public.space_notification_muted(uuid), public.set_space_notification_muted(uuid,boolean),
  public.register_notification_device(text,text), public.unregister_notification_device(text),
  public.resolve_space_notification_target(uuid,text,text) from public, anon;
grant execute on function public.my_space_notifications(bigint), public.has_unread_space_notifications(), public.read_space_notification(bigint),
  public.space_notification_muted(uuid), public.set_space_notification_muted(uuid,boolean),
  public.register_notification_device(text,text), public.unregister_notification_device(text),
  public.resolve_space_notification_target(uuid,text,text) to authenticated;
