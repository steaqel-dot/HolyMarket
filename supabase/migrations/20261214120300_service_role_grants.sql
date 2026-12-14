-- Newer Supabase projects do not grant table privileges to service_role by
-- default. The `api` Edge Function works as service_role, so grant them
-- explicitly. anon/authenticated still have no access (RLS, no policies).
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
