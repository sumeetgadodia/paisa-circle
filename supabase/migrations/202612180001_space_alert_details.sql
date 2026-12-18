-- Alerts focus on expense submissions and decisions. Chat still has its own feed.
drop trigger notify_shared_message on public.space_posts;

create or replace function public.my_space_notifications(before_id bigint default null)
returns table (id text, space_id uuid, space_name text, kind text, expense_id uuid, post_id text,
               created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select n.id::text, n.entity_id, e.name, n.kind, n.expense_id, n.post_id::text, n.created_at, n.read_at
  from public.space_notifications n
  join public.entity_members m on m.entity_id = n.entity_id and m.user_id = n.recipient_id
  join public.entities e on e.id = n.entity_id
  where n.recipient_id = auth.uid() and n.kind <> 'message'
    and (before_id is null or n.id < before_id)
    and (n.kind <> 'approval_needed' or m.role in ('owner', 'admin'))
  order by n.id desc limit 40;
$$;

create or replace function public.has_unread_space_notifications() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.space_notifications n
    join public.entity_members m on m.entity_id = n.entity_id and m.user_id = n.recipient_id
    where n.recipient_id = auth.uid() and n.read_at is null and n.kind <> 'message'
      and (n.kind <> 'approval_needed' or m.role in ('owner', 'admin'))
  );
$$;

create or replace function public.my_space_notification_details(before_id bigint default null)
returns table (
  id text, space_id uuid, space_name text, kind text, expense_id uuid, post_id text,
  created_at timestamptz, read_at timestamptz, actor_name text, preview text,
  amount_minor bigint, currency text
)
language sql stable security definer set search_path = ''
as $$
  select n.id, n.space_id, n.space_name, n.kind, n.expense_id, n.post_id,
    n.created_at, n.read_at, nullif(btrim(profile.display_name), ''),
    left(regexp_replace(btrim(expense.merchant), '[[:space:]]+', ' ', 'g'), 140),
    expense.amount_minor, expense.currency
  from public.my_space_notifications(before_id) n
  left join public.expenses expense on expense.id = n.expense_id and expense.entity_id = n.space_id
    and case n.kind
      when 'expense_saved' then expense.status = 'approved'
      when 'approval_needed' then expense.status in ('pending', 'approved', 'declined')
      when 'expense_approved' then expense.submitted_by = auth.uid() and expense.status = 'approved'
      when 'expense_declined' then expense.submitted_by = auth.uid() and expense.status = 'declined'
      else false end
  left join lateral (
    select approval.admin_user_id
    from public.expense_approvals approval
    where approval.expense_id = expense.id and approval.decided_at <= n.created_at
      and ((n.kind = 'expense_approved' and approval.decision = 'approved')
        or (n.kind = 'expense_declined' and approval.decision = 'declined'))
    order by approval.decided_at desc, approval.id desc limit 1
  ) decision on true
  left join public.profiles profile on profile.id = case
    when n.kind in ('expense_saved', 'approval_needed') then expense.submitted_by
    else decision.admin_user_id end
  order by n.id::bigint desc;
$$;

revoke all on function public.my_space_notification_details(bigint) from public, anon;
grant execute on function public.my_space_notification_details(bigint) to authenticated;
