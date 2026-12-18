-- Earlier clients store sent user messages without a visibility marker. Recover
-- those turns without inferring which unmarked assistant responses are shareable.
do $$
declare
  session record;
  legacy_questions jsonb;
begin
  lock table public.chat_sessions in share row exclusive mode;

  -- Reuse the original projection and deduplication to restore missing turns.
  -- The original timestamps are unknown. Backfills intentionally emit no alerts.
  for session in
    select s.entity_id, s.user_id, s.messages
    from public.chat_sessions s
    join public.entity_members m on m.entity_id = s.entity_id and m.user_id = s.user_id
    where m.role in ('owner', 'admin', 'member')
    order by s.updated_at, s.entity_id, s.user_id
  loop
    select coalesce(jsonb_agg(item order by position), '[]'::jsonb) into legacy_questions
    from jsonb_array_elements(session.messages) with ordinality as m(item, position)
    where item->>'role' = 'user' and not (item ? 'spaceVisibility');
    perform public.project_tara_transcript(session.entity_id, session.user_id, legacy_questions, true);
  end loop;

  create or replace function public.sync_space_transcript() returns trigger
  language plpgsql security definer set search_path = ''
  as $trigger$
  begin
    if tg_op = 'UPDATE' and (new.entity_id, new.user_id) is distinct from (old.entity_id, old.user_id) then
      raise exception 'A Tara session cannot be moved to another space or member.' using errcode = '22023';
    end if;
    perform 1 from public.entity_members m where m.entity_id = new.entity_id
      and m.user_id = new.user_id and m.role in ('owner', 'admin', 'member') for share;
    if found then
      -- Project both generations of clients in message order. Explicit visibility
      -- markers still govern current clients, including private messages.
      perform public.project_tara_transcript(new.entity_id, new.user_id, coalesce((
        select jsonb_agg(case
          when entry->>'role' = 'user' and not (entry ? 'spaceVisibility')
            and entry->>'id' ~ '^[A-Za-z0-9_-]{1,128}$'
            then entry || '{"spaceVisibility":"sent"}'::jsonb
          else entry end order by position)
        from jsonb_array_elements(new.messages) with ordinality as m(entry, position)
      ), '[]'::jsonb), false);
    end if;
    return new;
  end;
  $trigger$;
end;
$$;
