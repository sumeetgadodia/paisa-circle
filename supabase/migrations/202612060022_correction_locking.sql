do $$declare definition text;begin
 select pg_get_functiondef('public.correct_expense_payment(uuid,uuid,text,bigint,date,text,uuid,text)'::regprocedure) into definition;
 definition:=replace(definition,'if amount_minor<=0','select * into row from expenses where id=expense_id for update; if amount_minor<=0');
 definition:=replace(definition,'update receipt_assets set expense_id=replacement where receipt_assets.expense_id=row.id;','update receipt_assets set expense_id=replacement where receipt_assets.expense_id=row.id; update recurring_rules r set next_due=greatest(r.next_due,old.next_due) from recurring_rules old where r.source_expense_id=replacement and old.source_expense_id=row.id;');
 execute definition;
end $$;
