create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'dispatch_emails_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'dispatch_emails_secret', 'Shared secret for the dispatch-emails scheduler');
  end if;
end;
$$;

create or replace function public.verify_dispatch_secret(p text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'dispatch_emails_secret' and decrypted_secret = p
  );
$$;

revoke all on function public.verify_dispatch_secret(text) from public, anon, authenticated;
grant execute on function public.verify_dispatch_secret(text) to service_role;

select cron.schedule(
  'dispatch-emails',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://ubrkrppiscxtoivytujy.supabase.co/functions/v1/dispatch-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVicmtycHBpc2N4dG9pdnl0dWp5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQwNzI4MzQsImV4cCI6MjEwOTY0ODgzNH0.pxthD6YLsqIFHpHzRdlhQCcE6g6x_G4tOaEzzRAweuE',
      'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'dispatch_emails_secret')
    ),
    body := '{}'::jsonb
  )
  where exists (select 1 from public.email_outbox where status = 'pending');
  $job$
);
