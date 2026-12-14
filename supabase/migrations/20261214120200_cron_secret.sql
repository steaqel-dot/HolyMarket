-- Shared secret for /api/cron/reconcile, generated inside the database.
-- pg_cron sends it from Vault; the `api` function reads the same value through
-- hm_cron_secret() (service_role only), so nobody has to copy it by hand.
-- A CRON_SECRET function secret, if set, still takes precedence.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'hm_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'hm_cron_secret',
      'Shared secret for /api/cron/reconcile');
  end if;
end $$;

create or replace function public.hm_cron_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'hm_cron_secret' limit 1;
$$;

revoke all on function public.hm_cron_secret() from public, anon, authenticated;
grant execute on function public.hm_cron_secret() to service_role;
