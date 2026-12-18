create function public.my_space_notification_details(before_id bigint default null)
returns table (
  id text, space_id uuid, space_name text, kind text, expense_id uuid, post_id text,
  created_at timestamptz, read_at timestamptz, actor_name text, preview text,
  amount_minor bigint, currency text
)
language sql stable security definer set search_path = ''
as $$
  select n.id, n.space_id, n.space_name, n.kind, n.expense_id, n.post_id,
    n.created_at, n.read_at, nullif(btrim(profile.display_name), ''),
    left(regexp_replace(btrim(coalesce(post.body, expense.merchant, '')), '[[:space:]]+', ' ', 'g'), 140),
    expense.amount_minor, expense.currency
  from public.my_space_notifications(before_id) n
  left join public.space_posts post on post.id = n.post_id::bigint
    and post.entity_id = n.space_id and post.kind = 'question'
  left join public.expenses expense on expense.id = n.expense_id and expense.entity_id = n.space_id
    and case n.kind
      when 'expense_saved' then expense.status = 'approved'
      when 'approval_needed' then expense.status in ('pending', 'approved', 'declined')
      when 'expense_approved' then expense.submitted_by = auth.uid() and expense.status = 'approved'
      when 'expense_declined' then expense.submitted_by = auth.uid() and expense.status = 'declined'
      else false end
  left join public.profiles profile on profile.id = coalesce(post.sender_id, expense.submitted_by)
  order by n.id::bigint desc;
$$;

revoke all on function public.my_space_notification_details(bigint) from public, anon;
grant execute on function public.my_space_notification_details(bigint) to authenticated;
