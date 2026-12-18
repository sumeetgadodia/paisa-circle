-- Run against a migrated local database. All fixtures are rolled back.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  space_id uuid;
  other_space uuid;
  saved uuid;
  pending uuid;
  declined uuid;
  fixture_token text := 'fixture-' || gen_random_uuid();
  owner_token text := 'fixture-' || gen_random_uuid();
  batch uuid := gen_random_uuid();
  message_id bigint;
  notice text;
  payload jsonb;
  delivery record;
begin
  insert into auth.users(id,email)
  select id, id || '@example.test' from unnest(array[owner_id, member_id, viewer_id, outsider_id]) id;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  space_id := public.create_entity('Notification test', 'personal');
  insert into public.entity_members(entity_id,user_id,role)
  values (space_id,member_id,'member'),(space_id,viewer_id,'viewer');
  update public.profiles set display_name = 'Fixture owner' where id = owner_id;
  perform public.register_notification_device(owner_token, 'android');

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  update public.profiles set display_name = 'Fixture member' where id = member_id;
  perform public.register_notification_device(fixture_token, 'android');
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  other_space := public.create_entity('Other space', 'personal');

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  payload := jsonb_build_array(jsonb_build_object('merchant','Cab', 'amount_minor',10025,
    'expense_date', current_date, 'category','Other','payer_user_id',owner_id,'payment_source','member'));
  saved := (public.submit_with_receipt(space_id,batch,payload,null)->0->>'id')::uuid;
  if (public.submit_with_receipt(space_id,batch,payload,null)->0->>'id')::uuid <> saved then
    raise exception 'Expense retry returned a different record';
  end if;
  if (select count(*) from public.space_notifications where expense_id = saved and kind = 'expense_saved') <> 2
     or exists(select 1 from public.space_notifications where expense_id = saved and recipient_id = owner_id) then
    raise exception 'Wrong recipient set for a saved expense';
  end if;
  if (select count(*) from public.notification_deliveries d join public.space_notifications n on n.id=d.notification_id
      where n.expense_id=saved) <> 1 then
    raise exception 'Saved expense created duplicate or unauthorized device deliveries';
  end if;

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  payload := jsonb_build_array(payload->0 || jsonb_build_object('merchant','Hotel','payer_user_id',member_id));
  pending := (public.submit_with_receipt(space_id,gen_random_uuid(),payload,null)->0->>'id')::uuid;
  if (select count(*) from public.space_notifications where expense_id = pending) <> 1
     or not exists(select 1 from public.space_notifications where expense_id = pending and recipient_id = owner_id and kind = 'approval_needed')
     or public.resolve_space_notification_target(space_id,'approval',pending::text) is not null then
    raise exception 'Wrong approval audience';
  end if;

  insert into public.chat_sessions(entity_id,user_id,messages,drafts) values
    (space_id,member_id,'[
       {"id":"fixture-message","role":"user","text":"Is the cab booked?","spaceVisibility":"sent"},
       {"id":"fixture-attachment","role":"user","text":"receipt.png","spaceVisibility":"attachment"},
       {"id":"fixture-reply","role":"assistant","text":"Checking.","spaceVisibility":"reply"},
       {"id":"fixture-private","role":"user","text":"private edit","spaceVisibility":"private"}
     ]','[{"merchant":"Private draft"}]');
  update public.chat_sessions set messages=messages where entity_id=space_id and user_id=member_id;
  select id into strict message_id from public.space_posts where entity_id=space_id and source_id='tara:fixture-message';
  if exists(select 1 from public.space_notifications where entity_id=space_id and kind='message') then
    raise exception 'Chat messages must stay out of expense Alerts';
  end if;

  update public.chat_sessions set messages = messages || '[
    {"id":"fixture-legacy-message","role":"user","text":"Legacy client turn"},
    {"id":"fixture-legacy-private","role":"assistant","text":"Unmarked draft review"}
  ]'::jsonb where entity_id=space_id and user_id=member_id;
  update public.chat_sessions set messages=messages where entity_id=space_id and user_id=member_id;
  if not exists(select 1 from public.space_posts where entity_id=space_id
      and source_id='tara:fixture-legacy-message' and sent_at is not null)
    or exists(select 1 from public.space_posts where entity_id=space_id
      and source_id='tara:fixture-legacy-private')
    or exists(select 1 from public.space_notifications where entity_id=space_id and kind='message') then
    raise exception 'An older client must share the sent user turn exactly once and keep its draft response private';
  end if;

  perform public.set_space_notification_muted(space_id, true);
  if exists(select 1 from public.notification_deliveries where token=fixture_token) then
    raise exception 'Muting did not cancel queued push';
  end if;
  perform public.set_space_notification_muted(space_id, false);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if public.resolve_space_notification_target(space_id,'approval',pending::text) is distinct from 'pending' then
    raise exception 'Approver cannot resolve pending expense';
  end if;
  perform public.decide_expense(pending,'approved');
  perform public.decide_expense(pending,'approved');
  if (select count(*) from public.space_notifications where expense_id=pending and kind='expense_approved') <> 1
     or not exists(select 1 from public.space_notifications where expense_id=pending and kind='expense_saved' and recipient_id=viewer_id)
     or public.resolve_space_notification_target(space_id,'approval',pending::text) is distinct from 'approved' then
    raise exception 'Approval event multiplied on replay or missed the saved-expense audience';
  end if;

  select * into strict delivery from public.claim_notification_deliveries() where expense_id=pending;
  if delivery.kind <> 'expense_approved' or delivery.token <> fixture_token
     or exists(select 1 from public.claim_notification_deliveries() where expense_id=pending) then
    raise exception 'Approval push was claimed twice or an already decided request was sent';
  end if;
  perform public.finish_notification_delivery(delivery.notification_id::bigint,delivery.token,delivery.lease,delivery.device_updated_at,'sent');

  perform set_config('request.jwt.claim.sub',member_id::text,true);
  declined := (public.submit_with_receipt(space_id,gen_random_uuid(),payload,null)->0->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.decide_expense(declined,'declined');
  if not exists(select 1 from public.space_notifications where expense_id=declined and kind='expense_declined' and recipient_id=member_id)
    or exists(select 1 from public.space_notifications where expense_id=declined and kind='expense_saved') then
    raise exception 'Decline should notify the submitter only';
  end if;

  set local role authenticated;
  if not public.has_unread_space_notifications() then
    raise exception 'Unread inbox indicator is missing';
  end if;
  select id into strict notice from public.my_space_notifications()
  where expense_id=pending and kind='approval_needed';
  if not exists(select 1 from public.my_space_notification_details()
    where id=notice and actor_name='Fixture member' and preview='Hotel' and amount_minor=10025) then
    raise exception 'Approval request is missing the submitter, expense or amount';
  end if;
  perform public.read_space_notification(notice::bigint);
  if not exists(select 1 from public.my_space_notifications() where id=notice and read_at is not null) then
    raise exception 'Inbox could not mark its own alert as read';
  end if;
  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  if public.has_unread_space_notifications() or exists(select 1 from public.my_space_notifications())
    or exists(select 1 from public.my_space_notification_details())
    or public.resolve_space_notification_target(space_id,'message',message_id::text) is not null then
    raise exception 'Notification metadata leaked outside the space';
  end if;
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  if not exists(select 1 from public.my_space_notification_details()
    where expense_id=saved and kind='expense_saved' and actor_name='Fixture owner'
      and preview='Cab' and amount_minor=10025)
    or not exists(select 1 from public.my_space_notification_details()
    where expense_id=pending and kind='expense_approved' and actor_name='Fixture owner'
      and preview='Hotel' and amount_minor=10025)
    or not exists(select 1 from public.my_space_notification_details()
    where expense_id=declined and kind='expense_declined' and actor_name='Fixture owner'
      and preview='Hotel' and amount_minor=10025) then
    raise exception 'Expense or decision alerts are missing the authorized actor, expense or amount';
  end if;
  if public.resolve_space_notification_target(other_space,'expense',saved::text) is not null
     or public.resolve_space_notification_target(space_id,'decision',pending::text) is distinct from 'approved' then
    raise exception 'A linked expense escaped its space or the submitter cannot see the decision';
  end if;
  reset role;

  delete from public.entity_members where entity_id=space_id and user_id=member_id;
  if exists(select 1 from public.my_space_notifications())
    or exists(select 1 from public.claim_notification_deliveries() where recipient_id=member_id) then
    raise exception 'Removed member can still access or receive space notifications';
  end if;
end;
$test$;
rollback;
