-- Onboarding requires an authenticated caller. Trigger helpers are internal.
revoke execute on function public.create_space_setup(text,text,text,text[],bigint,text,text,date,date)
  from public, anon;
revoke execute on function public.capture_confirmed_recurrence(),
  public.copy_corrected_receipts(), public.protect_member_removal()
  from public, anon, authenticated;

-- Signed-in reporting continues to use the invoker views and underlying RLS.
revoke select on public.entity_expense_daily, public.entity_expense_weekly,
  public.entity_expense_monthly from public, anon;
