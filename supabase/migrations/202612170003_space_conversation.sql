create table public.space_posts (
  id bigint generated always as identity primary key,
  entity_id uuid not null references public.entities(id) on delete cascade,
  sender_id uuid not null references auth.users(id),
  source_id text not null,
  kind text not null check (kind in ('question', 'tara', 'saved')),
  body text,
  expense_id uuid,
  sent_at timestamptz default clock_timestamp(),
  unique (entity_id, sender_id, source_id),
  check (body is not null and char_length(body) between 1 and 4000)
);

create index space_posts_feed_idx on public.space_posts (entity_id, id desc);
alter table public.space_posts enable row level security;
revoke all on public.space_posts from public, anon, authenticated;

-- Project the sent transcript only. Drafts, actions, intake context, and assets
-- remain in the existing per-user session. The sender comes from that session's key.
create function public.project_tara_transcript(
  target_entity uuid, author uuid, transcript jsonb, historical boolean
) returns void
language sql security definer set search_path = ''
as $$
  with messages as (
    select item, position, item->>'text' as copy, item->>'role' as role,
      coalesce(item->>'kind', 'text') as kind
    from jsonb_array_elements(transcript) with ordinality as m(item, position)
    where jsonb_typeof(item) = 'object' and jsonb_typeof(item->'text') = 'string'
  ), references_checked as (
    select *, copy ~* '(storage/v1/object|data:(image|application)/|[?&]token=|^Receipt attached|[[:xdigit:]-]{36}/[[:xdigit:]-]{36}/[[:xdigit:]-]{36})' as has_private_reference
    from messages
  ), classified as (
    select *, (
      item->>'spaceVisibility' = 'attachment' or has_private_reference
      or (role = 'user' and copy ~ '[0-9]' and (
        (select count(*) from regexp_split_to_table(copy, E'\\r?\\n') as lines(line)
          where btrim(line) <> '') >= 3
        or (copy !~ '[?][[:space:]]*$' and copy ~* '\m(invoice|receipt|bill total|amount paid|grand total|upi|transaction id)\M')
      ))
    ) is_document
    from references_checked
  ), turns as (
    select *, max(position) filter (where role = 'user') over (order by position) as turn
    from classified
  ), displayed as (
    select m.position, m.role, m.kind,
      case
        when m.role = 'user' and m.is_document then 'Shared a receipt or document with Tara for review.'
        when m.kind = 'saved' then 'An expense was submitted. Check Activity for its status.'
        else left(m.copy, 4000)
      end as body,
      case when m.kind = 'saved' and jsonb_typeof(m.item->'expenseIds') = 'array'
        and (m.item->'expenseIds'->>0) ~* '^[[:xdigit:]]{8}(-[[:xdigit:]]{4}){3}-[[:xdigit:]]{12}$'
        then (m.item->'expenseIds'->>0)::uuid end as recorded_expense,
      coalesce(
        case when m.item->>'id' ~ '^[A-Za-z0-9_-]{1,128}$' then 'tara:' || (m.item->>'id') end,
        'legacy:' || md5(m.item::text) || ':' ||
          row_number() over (partition by m.item order by m.position)::text
      ) as source
    from turns m
    left join classified question on question.position = m.turn
    where nullif(btrim(m.copy), '') is not null

      and (historical or m.item->>'spaceVisibility' in ('sent', 'attachment', 'reply'))
      and m.item->>'spaceVisibility' is distinct from 'private'
      and (
        m.role = 'user'
        or (m.role = 'assistant' and (
          m.kind = 'saved'
          or (not coalesce(m.is_document, false) and not coalesce(question.is_document, false)
            and m.turn is not null
            and (m.item->>'spaceVisibility' = 'reply' or (historical and m.kind in ('text', 'help', 'insight')
              and m.copy !~* '^(How much did you spend on|Tell me what to change|Which saved expense|I cleared that draft|Discarded|Those expenses were already recorded|Your unfinished expense|This space records INR|Kept your expense|Cancelled|Undone|Receipt attached)')))
        ))
      )
  )
  insert into public.space_posts (entity_id, sender_id, source_id, kind, body, expense_id, sent_at)
  select target_entity, author, source,
    case when d.role = 'user' then 'question' when d.kind = 'saved' then 'saved' else 'tara' end,
    d.body, e.id, case when historical then null else clock_timestamp() end
  from displayed d
  left join public.expenses e on e.id = d.recorded_expense and e.entity_id = target_entity
    and e.submitted_by = author
  where not exists (select 1 from public.space_posts old where old.entity_id = target_entity
    and old.sender_id = author and old.source_id = d.source)
  order by position
  on conflict (entity_id, sender_id, source_id) do nothing
$$;

create function public.sync_space_transcript() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.entity_id, new.user_id) is distinct from (old.entity_id, old.user_id) then
    raise exception 'A Tara session cannot be moved to another space or member.' using errcode = '22023';
  end if;
  perform 1 from public.entity_members m where m.entity_id = new.entity_id
    and m.user_id = new.user_id and m.role in ('owner', 'admin', 'member') for share;
  if found then
    perform public.project_tara_transcript(new.entity_id, new.user_id, new.messages, false);
  end if;
  return new;
end;
$$;
revoke all on function public.project_tara_transcript(uuid, uuid, jsonb, boolean),
  public.sync_space_transcript() from public, anon, authenticated;

-- Prevent a session write from falling between the import and trigger installation.
do $$
declare session record;
begin
  lock table public.chat_sessions in share row exclusive mode;
  -- Legacy arrays preserve per-person order. Session update time is the only
  -- available cross-person ordering signal and is used solely to order batches.
  for session in
    select entity_id, user_id, messages from public.chat_sessions
    order by updated_at, entity_id, user_id
  loop
    perform public.project_tara_transcript(session.entity_id, session.user_id, session.messages, true);
  end loop;
  create trigger sync_space_transcript after insert or update of entity_id, user_id, messages on public.chat_sessions
    for each row execute function public.sync_space_transcript();
end;
$$;

create function public.space_conversation(target_entity uuid, before_post bigint default null)
returns table(
  id text, message_id text, sender_id uuid, sender_name text, avatar_url text, kind text, body text,
  sent_at timestamptz, expense_id uuid, merchant text, amount_minor bigint, currency text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_entity_member(target_entity) then
    raise exception 'Space access denied.' using errcode = '42501';
  end if;
  return query
  select p.id::text, case when p.source_id like 'tara:%' then substr(p.source_id, 6) end, p.sender_id, coalesce(nullif(btrim(profile.display_name), ''), 'Member'),
    case when member.user_id is not null then
      left(coalesce(nullif(identity.raw_user_meta_data->>'avatar_url', ''), identity.raw_user_meta_data->>'picture'), 2048)
    end,
    p.kind, p.body, p.sent_at, e.id, e.merchant, e.amount_minor, e.currency
  from public.space_posts p
  left join public.profiles profile on profile.id = p.sender_id
  left join public.entity_members member on member.entity_id = p.entity_id and member.user_id = p.sender_id
  left join auth.users identity on identity.id = member.user_id
  left join public.expenses e on e.id = p.expense_id and e.entity_id = p.entity_id and e.status = 'approved'
  where p.entity_id = target_entity and (before_post is null or p.id < before_post)
  order by p.id desc limit 51;
end;
$$;

revoke all on function public.space_conversation(uuid, bigint) from public, anon;
grant execute on function public.space_conversation(uuid, bigint) to authenticated;
