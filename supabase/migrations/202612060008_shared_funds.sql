create or replace function public.space_people(target_entity uuid)
returns table(user_id uuid,display_name text,role text) language sql stable security definer set search_path=public as $$
 select m.user_id,coalesce(nullif(p.display_name,''),'Member'),m.role from entity_members m left join profiles p on p.id=m.user_id
 where m.entity_id=target_entity and public.is_entity_member(target_entity)
$$;
create table public.space_fund_entries(
 id uuid primary key default gen_random_uuid(),entity_id uuid not null references entities(id),
 amount_minor bigint not null check(amount_minor<>0),note text not null,
 expense_id uuid unique references expenses(id),actor_user_id uuid not null references auth.users(id),created_at timestamptz not null default now()
);
alter table public.space_fund_entries enable row level security;
create policy "members read shared funds" on public.space_fund_entries for select using(public.is_entity_member(entity_id));
alter table public.expenses add column payment_source text not null default 'member' check(payment_source in ('member','shared_fund'));
create or replace function public.add_shared_funds(target_entity uuid,amount_minor bigint,note text)
returns void language plpgsql security definer set search_path=public as $$
begin
 if not public.is_entity_admin(target_entity) then raise exception 'Only admins can record funds'; end if;
 if amount_minor<=0 or note is null or length(trim(note))=0 then raise exception 'Enter a positive amount and note'; end if;
 perform 1 from entities where id=target_entity for update;
 insert into space_fund_entries(entity_id,amount_minor,note,actor_user_id) values(target_entity,amount_minor,note,auth.uid());
 insert into audit_logs(scope_entity_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(target_entity,auth.uid(),'funds.recorded','entity',target_entity,jsonb_build_object('amount_minor',amount_minor,'note',note));
end $$;
create or replace function public.debit_shared_fund() returns trigger language plpgsql security definer set search_path=public as $$
declare available bigint;
begin
 if TG_OP='UPDATE' then
  if old.status='approved' and old.payment_source='shared_fund' and
   row(new.amount_minor,new.entity_id,new.status,new.payment_source) is distinct from row(old.amount_minor,old.entity_id,old.status,old.payment_source) then
   raise exception 'An approved shared-fund payment cannot be edited directly';
  end if;
 end if;
 if new.status='approved' and new.payment_source='shared_fund' and not exists(select 1 from space_fund_entries where expense_id=new.id) then
  perform 1 from entities where id=new.entity_id for update;
  select coalesce(sum(amount_minor),0) into available from space_fund_entries where entity_id=new.entity_id;
  if available<new.amount_minor then raise exception 'Not enough shared funds. Ask an admin to record funds first.'; end if;
  insert into space_fund_entries(entity_id,amount_minor,note,expense_id,actor_user_id)
  values(new.entity_id,-new.amount_minor,'Expense paid from shared funds',new.id,new.submitted_by);
 end if;
 return new;
end $$;
create trigger debit_shared_fund after insert or update on expenses for each row execute function public.debit_shared_fund();
