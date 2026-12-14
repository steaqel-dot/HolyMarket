-- Runs every minute: finishes purchases whose outcome was unknown (LZT timeout
-- or 5xx) and refunds reservations that were never sent. Project-specific, so
-- it is not a migration. Replace <PROJECT_REF> and <CRON_SECRET> (the same
-- value as the CRON_SECRET secret of the `api` function) before running.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('<CRON_SECRET>', 'hm_cron_secret', 'Shared secret for /api/cron/reconcile');

select cron.schedule(
  'hm-reconcile-account-orders',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/api/cron/reconcile',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'hm_cron_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  where exists (
    select 1 from public.account_orders
    where status in ('reserved', 'processing', 'pending_verification')
  );
  $$
);
