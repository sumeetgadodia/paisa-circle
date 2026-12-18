-- Run after migrations against local Postgres. Every fixture is rolled back.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  space_id uuid;
  other_id uuid;
  approved_id uuid;
  pending_id uuid;
  denied boolean;
  payload jsonb;
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (owner_id,owner_id||'@example.test','{"avatar_url":"https://photo.googleusercontent.com/alex"}'),
    (member_id,member_id||'@example.test','{}'),
    (outsider_id,outsider_id||'@example.test','{}'),
    (viewer_id,viewer_id||'@example.test','{}');
  update public.profiles set display_name='Alex Rao' where id=owner_id;
  update public.profiles set display_name='Devika Shah' where id=member_id;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  space_id:=public.create_entity('Synthetic shared conversation','personal');
  insert into public.entity_members(entity_id,user_id,role)
    values(space_id,member_id,'member'),(space_id,viewer_id,'viewer');
  payload:=jsonb_build_object('merchant','Approved sample','amount_minor',10025,
    'expense_date',current_date,'category','Other','payer_user_id',owner_id,'payment_source','member');
  approved_id:=(public.submit_with_receipt(space_id,gen_random_uuid(),jsonb_build_array(payload),null)->0->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  payload:=payload||jsonb_build_object('merchant','Pending sample','payer_user_id',member_id);
  pending_id:=(public.submit_with_receipt(space_id,gen_random_uuid(),jsonb_build_array(payload),null)->0->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  other_id:=public.create_entity('Other synthetic space','personal');

  perform public.project_tara_transcript(space_id,owner_id,'[
    {"id":"older-user","role":"user","text":"Earlier question"},
    {"id":"older-tara","role":"assistant","kind":"insight","text":"Earlier reply"},
    {"id":"older-file","role":"user","text":"invoice UPI transaction id 123"},
    {"id":"older-draft","role":"assistant","kind":"draft","text":"private OCR detail","expenseIds":["private-id"]}
  ]',true);
  perform public.project_tara_transcript(space_id,member_id,'[
    {"id":"older-user","role":"user","text":"Other member’s earlier question"}
  ]',true);

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  insert into public.chat_sessions(entity_id,user_id,messages,drafts,metadata)
  values(space_id,owner_id,('[
    {"id":"new-user","role":"user","text":"How much did I spend?","spaceVisibility":"sent"},
    {"id":"new-tara","role":"assistant","text":"You spent ₹100.25.","kind":"insight","spaceVisibility":"reply"},
    {"id":"new-file","role":"user","text":"private attachment filename","spaceVisibility":"attachment"},
    {"id":"new-error","role":"assistant","text":"private asset identifier","kind":"error"},
    {"id":"new-approved","role":"assistant","text":"Approved fixture","kind":"saved","spaceVisibility":"reply","expenseIds":["' || approved_id || '"]},
    {"id":"new-pending","role":"assistant","text":"Should remain a generic confirmation","kind":"saved","spaceVisibility":"reply","expenseIds":["' || pending_id || '"]}
  ]')::jsonb,'[{"merchant":"private draft merchant"}]','{"composer":"private composer text"}');
  update public.chat_sessions set messages=messages where entity_id=space_id and user_id=owner_id;
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  if (select count(*) from public.space_conversation(space_id))<>9 then
    raise exception 'Expected nine distinct visible items';
  end if;
  if (select count(*) from public.space_conversation(space_id) where sent_at is null)<>4 then
    raise exception 'Historical rows must retain unknown send times';
  end if;
  if not exists(select 1 from public.space_conversation(space_id)
    where sender_id=owner_id and sender_name='Alex Rao' and avatar_url like '%/alex' and kind='tara' and body='You spent ₹100.25.') then
    raise exception 'Tara reply lost requester attribution or avatar';
  end if;
  if exists(select 1 from public.space_conversation(space_id) where body ~* 'private|invoice|transaction id') then
    raise exception 'Receipt fields or draft text were projected';
  end if;
  if exists(select 1 from public.chat_sessions where entity_id=space_id and user_id=owner_id) then
    raise exception 'A member can read another person’s private session';
  end if;
  if not exists(select 1 from public.space_conversation(space_id) where expense_id=approved_id and amount_minor=10025) then
    raise exception 'Approved share missing for the second member';
  end if;
  denied:=false;
  begin
    perform public.undo_expense_batch(array[approved_id]);
  exception when raise_exception then denied:=true; end;
  if not denied then raise exception 'A regular member reversed another member’s expense'; end if;
  if exists(select 1 from public.space_conversation(space_id) where expense_id=pending_id or body like '%generic confirmation%') then
    raise exception 'A pending or forged expense was shared';
  end if;
  insert into public.chat_sessions(entity_id,user_id,messages) values
    (space_id,member_id,'[{"id":"member-turn","role":"user","text":"Member reply","spaceVisibility":"sent"}]');

  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  if not exists(select 1 from public.space_conversation(space_id) where body='Member reply') then
    raise exception 'Viewer cannot read the group';
  end if;
  insert into public.chat_sessions(entity_id,user_id,messages) values
    (space_id,viewer_id,'[{"id":"viewer-turn","role":"user","text":"View-only send","spaceVisibility":"sent"}]');
  if exists(select 1 from public.space_conversation(space_id) where body='View-only send') then
    raise exception 'Viewer was allowed to publish a turn';
  end if;

  perform set_config('request.jwt.claim.sub',outsider_id::text,true);
  denied:=false;
  begin
    perform public.space_conversation(space_id);
  exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-member could read space conversation'; end if;
  denied:=false;
  begin
    insert into public.chat_sessions(entity_id,user_id,messages) values
      (space_id,outsider_id,'[{"id":"outsider-turn","role":"user","text":"Outsider send","spaceVisibility":"sent"}]');
  exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-member could write the space session'; end if;
  if exists(select 1 from public.space_conversation(other_id)) then
    raise exception 'Another space inherited shared messages';
  end if;
  reset role;
end;
$test$;
rollback;
