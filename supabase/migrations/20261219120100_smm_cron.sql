-- The reconcile cron (created by hand from the README) only calls the API
-- while account orders are in progress. Also call it while SMM orders are
-- being sent or delivered, and every 30 minutes so the SMM catalogue sync
-- (throttled to once per 6 hours in the API) runs on its own.
do $$
declare
  v_job bigint;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  select jobid into v_job from cron.job where command like '%/cron/reconcile%' limit 1;
  if v_job is null then
    return;
  end if;
  perform cron.alter_job(v_job, command := $cmd$
  select net.http_post(
    url     := 'https://deriieldeqprnnerxdss.supabase.co/functions/v1/api/cron/reconcile',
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
  )
  or exists (
    select 1 from public.smm_orders
    where status in ('reserved', 'sending', 'placed')
  )
  or extract(minute from now())::int % 30 = 0;
  $cmd$);
end $$;
