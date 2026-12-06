alter table public.budgets add column frequency text not null default 'monthly' check(frequency in ('weekly','monthly'));
insert into public.budgets(entity_id,month,amount_minor,currency,frequency)
select id,date_trunc('month',current_date)::date,5000000,'INR','monthly' from public.entities where name='Rustomjee Household'
on conflict(entity_id,month) do update set amount_minor=5000000,frequency='monthly';
