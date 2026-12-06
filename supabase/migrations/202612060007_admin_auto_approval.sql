-- Approval is decided on the server, never trusted to the browser.
create or replace function public.set_initial_expense_approval()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.submitted_by is distinct from auth.uid() then
   raise exception 'Expense submitter must match the signed-in user';
 end if;
 if not exists(select 1 from entity_members where entity_id=new.entity_id
   and user_id=auth.uid() and role in ('owner','admin','member')) then
   raise exception 'Expense submission requires an active member role';
 end if;
 if new.payer_user_id is null or new.allocation_type is null then
   raise exception 'Confirm payer and allocation before submitting';
 end if;
 if not exists(select 1 from entity_members where entity_id=new.entity_id and user_id=new.payer_user_id) then
   raise exception 'Payer must belong to this space';
 end if;
 new.status:=case when public.is_entity_admin(new.entity_id) then 'approved' else 'pending' end;
 return new;
end $$;
create trigger initial_expense_approval before insert on public.expenses
for each row execute function public.set_initial_expense_approval();

drop policy "members submit entity expenses" on public.expenses;
create policy "members submit entity expenses" on public.expenses for insert
with check (public.is_entity_member(entity_id) and submitted_by=auth.uid()
 and payer_user_id is not null and allocation_type is not null
 and (status='pending' or (status='approved' and public.is_entity_admin(entity_id))));

create or replace function public.record_admin_auto_approval()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='approved' and exists(select 1 from entity_members
 where entity_id=new.entity_id and user_id=new.submitted_by and role in ('owner','admin')) then
  if TG_OP='INSERT' or old.status='pending' then
   insert into expense_approvals(expense_id,admin_user_id,decision,note)
   values(new.id,new.submitted_by,'approved','Automatically approved: submitted by space owner or admin');
   insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
   values(new.entity_id,new.submitted_by,'expense.auto_approved','expense',new.id,'{"reason":"admin_submission"}');
  end if;
 end if;
 return new;
end $$;
create trigger admin_auto_approval_audit after insert or update of status on public.expenses
for each row execute function public.record_admin_auto_approval();

-- Reconcile existing owner/admin submissions; member submissions stay pending.
update public.expenses e set status='approved',updated_at=now()
where status='pending' and exists(select 1 from public.entity_members m
where m.entity_id=e.entity_id and m.user_id=e.submitted_by and m.role in ('owner','admin'));
