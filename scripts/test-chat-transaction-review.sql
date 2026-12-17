-- Run against a local database after applying migrations.
begin;
do $test$
declare
 user_id uuid:=gen_random_uuid();
 outsider uuid:=gen_random_uuid();
 test_space uuid;
 result jsonb;
 rejected boolean:=false;
begin
 insert into auth.users(id,email) values (user_id,user_id||'@example.test'), (outsider,outsider||'@example.test');
 perform set_config('request.jwt.claim.sub',user_id::text,true);
 test_space:=public.create_entity('Transaction review evaluation','personal');
 perform public.submit_with_receipt(test_space,gen_random_uuid(),jsonb_build_array(
  jsonb_build_object('merchant','Mixed supermarket receipt','amount_minor',10000,'category','Groceries','expense_date','2026-12-15','payer_user_id',user_id,'intake_suggestions',jsonb_build_object('line_items',jsonb_build_array(jsonb_build_object('name','Milk','amount',30,'category','Groceries'),jsonb_build_object('name','Soap','amount',70,'category','Home')))),
  jsonb_build_object('merchant','Corner market','amount_minor',4900,'category','Groceries','expense_date','2026-12-16','payer_user_id',user_id),
  jsonb_build_object('merchant','Newest taxi','amount_minor',3000,'category','Travel','expense_date','2026-12-17','payer_user_id',user_id)
 ));
 result:=public.chat_transaction_review(test_space,'2026-12-01','2026-12-17',null,'{}',true,2);
 if jsonb_array_length(result)<>2 or result->0->>'merchant'<>'Mixed supermarket receipt' then raise exception 'Largest ordering or limit failed: %',result;end if;
 result:=public.chat_transaction_review(test_space,'2026-12-01','2026-12-17',array['Groceries'],'{}',true,5);
 if result->0->>'merchant'<>'Corner market' or result->1->>'matched_minor'<>'3000' or result->1->>'amount_minor'<>'10000' then raise exception 'Category allocation failed: %',result;end if;
 result:=public.chat_transaction_review(test_space,'2026-12-01','2026-12-17',null,array['taxi'],false,5);
 if result->0->>'merchant'<>'Corner market' or jsonb_array_length(result)<>2 then raise exception 'Recent ordering or exclusion failed: %',result;end if;
 result:=public.chat_transaction_review(test_space,'2026-12-01','2026-12-02',null,'{}',true,5);
 if result<>'[]'::jsonb then raise exception 'Empty window failed: %',result;end if;
 if has_function_privilege('anon','public.chat_transaction_review(uuid,date,date,text[],text[],boolean,integer)','execute') then raise exception 'Anonymous execution allowed';end if;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 begin
  perform public.chat_transaction_review(test_space,'2026-12-01','2026-12-17');
 exception when raise_exception then
  if sqlerrm='Space access denied' then rejected:=true;else raise;end if;
 end;
 if not rejected then raise exception 'Outsider execution allowed';end if;
end $test$;

rollback;
