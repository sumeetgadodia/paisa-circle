-- Supabase installs pgcrypto in extensions. Include that trusted schema when
-- the onboarding function generates invitation tokens.
alter function public.onboard_space(text,text,text,text[])
  set search_path = public, extensions;
