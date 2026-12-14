-- HolyMarket core: Telegram users, balance and an append-only balance ledger.
--
-- Security model: the Mini App never talks to the database directly. Every
-- table has RLS enabled with no policies, so the anon/authenticated roles see
-- nothing; the `api` Edge Function uses the service role and calls the
-- SECURITY DEFINER functions below. All balance changes go through these
-- functions, each of which runs in a single transaction and locks the user row.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- users
create table if not exists public.users (
  id            uuid primary key default gen_random_uuid(),
  telegram_id   bigint not null unique,
  username      text,
  first_name    text,
  last_name     text,
  language_code text,
  photo_url     text,
  balance       numeric(14,2) not null default 0,
  is_blocked    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint users_balance_non_negative check (balance >= 0)
);

comment on table public.users is 'Mini App users, identified by a verified Telegram initData user id.';
comment on column public.users.balance is 'Spendable balance in RUB. Changed only through hm_* functions.';

-- --------------------------------------------------- balance ledger
create table if not exists public.balance_transactions (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.users(id) on delete restrict,
  amount          numeric(14,2) not null,           -- signed: + credit, - debit
  balance_after   numeric(14,2) not null,
  kind            text not null,
  reference_type  text,                             -- e.g. 'account_order'
  reference_id    uuid,
  idempotency_key text unique,
  comment         text,
  created_by      bigint,                           -- telegram id of an admin, if any
  created_at      timestamptz not null default now(),
  constraint balance_tx_kind check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund')),
  constraint balance_tx_nonzero check (amount <> 0)
);

create index if not exists balance_transactions_user_idx
  on public.balance_transactions (user_id, created_at desc);
create index if not exists balance_transactions_ref_idx
  on public.balance_transactions (reference_type, reference_id);

alter table public.users enable row level security;
alter table public.balance_transactions enable row level security;

-- --------------------------------------------- generic settings store
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by bigint
);
alter table public.app_settings enable row level security;

-- ------------------------------------------------------------ helpers
create or replace function public.hm_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists users_touch on public.users;
create trigger users_touch before update on public.users
  for each row execute function public.hm_touch_updated_at();

-- Create or refresh a user from verified Telegram data.
create or replace function public.hm_upsert_user(
  p_telegram_id bigint,
  p_username text,
  p_first_name text,
  p_last_name text,
  p_language_code text,
  p_photo_url text
) returns public.users
language plpgsql security definer set search_path = public as $$
declare
  u public.users;
begin
  insert into public.users (telegram_id, username, first_name, last_name, language_code, photo_url)
  values (p_telegram_id, p_username, p_first_name, p_last_name, p_language_code, p_photo_url)
  on conflict (telegram_id) do update
    set username      = excluded.username,
        first_name    = excluded.first_name,
        last_name     = excluded.last_name,
        language_code = excluded.language_code,
        photo_url     = excluded.photo_url
    where (users.username, users.first_name, users.last_name, users.language_code, users.photo_url)
      is distinct from (excluded.username, excluded.first_name, excluded.last_name, excluded.language_code, excluded.photo_url)
  returning * into u;

  if u.id is null then
    select * into u from public.users where telegram_id = p_telegram_id;
  end if;
  return u;
end $$;

-- Atomic manual balance change by an admin (also the only way to top up until
-- a payment provider is connected). Idempotent on p_idempotency_key.
create or replace function public.hm_admin_adjust_balance(
  p_user_id uuid,
  p_amount numeric,
  p_comment text,
  p_admin_telegram_id bigint,
  p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_balance numeric(14,2);
  v_existing public.balance_transactions;
begin
  if p_amount is null or p_amount = 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  select * into v_existing from public.balance_transactions where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('balance', v_existing.balance_after, 'transaction_id', v_existing.id, 'duplicate', true);
  end if;

  select balance into v_balance from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;
  if v_balance + p_amount < 0 then
    raise exception 'insufficient_funds' using errcode = 'P0001';
  end if;

  update public.users set balance = balance + p_amount where id = p_user_id
    returning balance into v_balance;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, comment, created_by, idempotency_key)
  values (p_user_id, p_amount, v_balance, 'admin_adjust', p_comment, p_admin_telegram_id, p_idempotency_key);

  return jsonb_build_object('balance', v_balance, 'duplicate', false);
end $$;
