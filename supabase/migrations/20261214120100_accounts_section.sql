-- «Аккаунты» section: orders of LZT.Market items, API error log, hidden items,
-- response cache, rate limiter and the atomic purchase state machine.
--
-- Order state machine:
--   reserved ──► processing ──► completed
--      │             │  ▲
--      │             ▼  │ (verification: was it bought by us?)
--      │      pending_verification ──► completed
--      ▼             ▼
--   refunded ◄───────┘
--
-- Money leaves the user balance at `reserved` (one transaction together with
-- the order row) and is returned only by hm_account_refund, which is
-- idempotent. `completed` and `refunded` are terminal.

-- ------------------------------------------------------------- orders
create table if not exists public.account_orders (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.users(id) on delete restrict,
  idempotency_key   text not null,
  lzt_item_id       bigint not null,
  category          text,                         -- LZT category slug, e.g. 'steam'
  category_id       integer,
  title             text not null,
  item_snapshot     jsonb not null default '{}',  -- public lot data at purchase time
  cost_amount       numeric(14,2) not null,       -- what we pay LZT (RUB)
  price_amount      numeric(14,2) not null,       -- what the user pays (RUB)
  profit_amount     numeric(14,2) generated always as (price_amount - cost_amount) stored,
  pricing_rule      jsonb not null default '{}',  -- markup settings applied
  status            text not null default 'reserved',
  attempts          integer not null default 0,
  last_attempt_at   timestamptz,                  -- last time a buy/verify outcome was recorded
  error_code        text,
  error_message     text,
  credentials_enc   text,                         -- AES-GCM ciphertext of login data, never plain
  lzt_buyer         jsonb,                        -- buyer/state info returned by LZT, no secrets
  locked_until      timestamptz,                  -- lease so only one worker drives an order
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  completed_at      timestamptz,
  refunded_at       timestamptz,
  constraint account_orders_status check (status in ('reserved', 'processing', 'pending_verification', 'completed', 'refunded')),
  constraint account_orders_amounts check (cost_amount > 0 and price_amount >= cost_amount),
  constraint account_orders_idem unique (user_id, idempotency_key)
);

-- One LZT lot can be in flight / sold through us only once at a time.
create unique index if not exists account_orders_item_active_uidx
  on public.account_orders (lzt_item_id)
  where status in ('reserved', 'processing', 'pending_verification', 'completed');

create index if not exists account_orders_user_idx on public.account_orders (user_id, created_at desc);
create index if not exists account_orders_status_idx on public.account_orders (status, updated_at);

drop trigger if exists account_orders_touch on public.account_orders;
create trigger account_orders_touch before update on public.account_orders
  for each row execute function public.hm_touch_updated_at();

create table if not exists public.account_order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.account_orders(id) on delete cascade,
  status      text not null,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists account_order_events_order_idx on public.account_order_events (order_id, id);

-- --------------------------------------------------- LZT API error log
create table if not exists public.lzt_api_errors (
  id            bigint generated always as identity primary key,
  method        text not null,
  endpoint      text not null,
  http_status   integer,                -- null = network error / timeout
  error_kind    text not null,          -- timeout | network | http | api | parse | config
  message       text,
  response_body text,                   -- truncated, secrets stripped
  order_id      uuid references public.account_orders(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists lzt_api_errors_created_idx on public.lzt_api_errors (created_at desc);

-- ------------------------------------------------- hidden offers
create table if not exists public.account_hidden_items (
  lzt_item_id bigint primary key,
  title       text,
  reason      text,
  hidden_by   bigint,
  created_at  timestamptz not null default now()
);

-- --------------------------------------------- response cache / limiter
create table if not exists public.lzt_cache (
  key         text primary key,
  payload     jsonb not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index if not exists lzt_cache_expires_idx on public.lzt_cache (expires_at);

create table if not exists public.lzt_rate_buckets (
  bucket        text not null,
  window_start  timestamptz not null,
  used          integer not null default 0,
  primary key (bucket, window_start)
);

alter table public.account_orders       enable row level security;
alter table public.account_order_events enable row level security;
alter table public.lzt_api_errors       enable row level security;
alter table public.account_hidden_items enable row level security;
alter table public.lzt_cache            enable row level security;
alter table public.lzt_rate_buckets     enable row level security;

-- Default pricing: 15 % markup, at least 10 ₽, at most 5 000 ₽.
insert into public.app_settings (key, value)
values ('accounts.pricing', '{"markup_percent": 15, "min_markup": 10, "max_markup": 5000}')
on conflict (key) do nothing;

-- ============================================================ functions

-- Fixed-window rate limiter shared by all Edge Function instances.
create or replace function public.hm_rate_take(p_bucket text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_used integer;
begin
  insert into public.lzt_rate_buckets (bucket, window_start, used)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start) do update
    set used = lzt_rate_buckets.used + 1
    where lzt_rate_buckets.used < p_limit
  returning used into v_used;

  -- occasional cleanup of old windows
  if random() < 0.02 then
    delete from public.lzt_rate_buckets where window_start < now() - interval '1 hour';
    delete from public.lzt_cache where expires_at < now() - interval '1 day';
  end if;

  return v_used is not null;
end $$;

create or replace function public.hm_account_log(p_order_id uuid, p_status text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.account_order_events (order_id, status, note) values (p_order_id, p_status, p_note);
$$;

-- Step 1. Reserve: create the order and debit the balance in one transaction.
-- Idempotent per (user, idempotency_key): a repeated call returns the same
-- order and never debits twice.
create or replace function public.hm_account_reserve(
  p_user_id uuid,
  p_idempotency_key text,
  p_lzt_item_id bigint,
  p_category text,
  p_category_id integer,
  p_title text,
  p_snapshot jsonb,
  p_cost numeric,
  p_price numeric,
  p_pricing_rule jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_order public.account_orders;
  v_balance numeric(14,2);
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if p_cost is null or p_cost <= 0 or p_price is null or p_price < p_cost then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  -- Serialises all money operations of this user.
  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;

  select * into v_order from public.account_orders
   where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', false,
                              'lzt_item_id', v_order.lzt_item_id);
  end if;

  if v_user.is_blocked then
    raise exception 'user_blocked' using errcode = 'P0001';
  end if;
  if v_user.balance < p_price then
    raise exception 'insufficient_funds' using errcode = 'P0001';
  end if;

  begin
    insert into public.account_orders (user_id, idempotency_key, lzt_item_id, category, category_id, title,
                                       item_snapshot, cost_amount, price_amount, pricing_rule, status)
    values (p_user_id, p_idempotency_key, p_lzt_item_id, p_category, p_category_id, p_title,
            coalesce(p_snapshot, '{}'), p_cost, p_price, coalesce(p_pricing_rule, '{}'), 'reserved')
    returning * into v_order;
  exception when unique_violation then
    raise exception 'item_busy' using errcode = 'P0001';
  end;

  update public.users set balance = balance - p_price where id = p_user_id
    returning balance into v_balance;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id, comment)
  values (p_user_id, -p_price, v_balance, 'purchase', 'account_order', v_order.id,
          'Покупка аккаунта #' || p_lzt_item_id);

  perform public.hm_account_log(v_order.id, 'reserved', 'Средства зарезервированы: ' || p_price);

  return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', true,
                            'lzt_item_id', v_order.lzt_item_id, 'balance', v_balance);
end $$;

-- Take a short exclusive lease on an order so that only one worker
-- (purchase request, status poll or cron) talks to LZT about it at a time.
create or replace function public.hm_account_lease(p_order_id uuid, p_seconds integer)
returns public.account_orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.account_orders;
begin
  update public.account_orders
     set locked_until = now() + make_interval(secs => p_seconds)
   where id = p_order_id
     and status in ('reserved', 'processing', 'pending_verification')
     and (locked_until is null or locked_until < now())
  returning * into v_order;
  return v_order;  -- all-null row when the lease was not acquired
end $$;

create or replace function public.hm_account_release(p_order_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.account_orders set locked_until = null where id = p_order_id;
$$;

-- Step 2. Mark that the buy request is about to be sent to LZT.
-- From this moment a failure is not automatically safe to refund: we must
-- first verify on LZT that the lot was not bought by us.
create or replace function public.hm_account_mark_processing(p_order_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  update public.account_orders
     set status = 'processing', attempts = attempts + 1, last_attempt_at = now()
   where id = p_order_id and status in ('reserved', 'processing')
  returning id into v_id;
  if v_id is not null then
    perform public.hm_account_log(p_order_id, 'processing', 'Запрос покупки отправлен в LZT.Market');
  end if;
  return v_id is not null;
end $$;

create or replace function public.hm_account_mark_pending(p_order_id uuid, p_code text, p_message text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  update public.account_orders
     set status = 'pending_verification', error_code = p_code, error_message = p_message,
         last_attempt_at = now()
   where id = p_order_id and status in ('reserved', 'processing', 'pending_verification')
  returning id into v_id;
  if v_id is not null then
    perform public.hm_account_log(p_order_id, 'pending_verification', coalesce(p_code, '') || ': ' || coalesce(p_message, ''));
  end if;
  return v_id is not null;
end $$;

-- Step 3a. Success.
create or replace function public.hm_account_complete(
  p_order_id uuid,
  p_credentials_enc text,
  p_lzt_buyer jsonb
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  update public.account_orders
     set status = 'completed',
         credentials_enc = coalesce(p_credentials_enc, credentials_enc),
         lzt_buyer = coalesce(p_lzt_buyer, lzt_buyer),
         error_code = null,
         error_message = null,
         completed_at = now(),
         locked_until = null
   where id = p_order_id and status in ('reserved', 'processing', 'pending_verification')
  returning id into v_id;
  if v_id is not null then
    perform public.hm_account_log(p_order_id, 'completed', 'Аккаунт получен');
  end if;
  return v_id is not null;
end $$;

-- Refresh stored credentials of an already completed order (re-opening it).
create or replace function public.hm_account_update_credentials(p_order_id uuid, p_credentials_enc text)
returns void language sql security definer set search_path = public as $$
  update public.account_orders set credentials_enc = p_credentials_enc
   where id = p_order_id and status = 'completed';
$$;

-- Step 3b. Failure: return the money. Idempotent: a second call is a no-op.
create or replace function public.hm_account_refund(p_order_id uuid, p_code text, p_message text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.account_orders;
  v_balance numeric(14,2);
begin
  select * into v_order from public.account_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'refunded' then
    return jsonb_build_object('refunded', false, 'reason', 'already_refunded');
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('refunded', false, 'reason', 'order_completed');
  end if;

  update public.users set balance = balance + v_order.price_amount where id = v_order.user_id
    returning balance into v_balance;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           comment, idempotency_key)
  values (v_order.user_id, v_order.price_amount, v_balance, 'refund', 'account_order', v_order.id,
          'Возврат за аккаунт #' || v_order.lzt_item_id, 'refund:' || v_order.id);

  update public.account_orders
     set status = 'refunded', error_code = p_code, error_message = p_message,
         refunded_at = now(), locked_until = null
   where id = p_order_id;

  perform public.hm_account_log(p_order_id, 'refunded', coalesce(p_code, '') || ': ' || coalesce(p_message, ''));
  return jsonb_build_object('refunded', true, 'balance', v_balance);
end $$;

-- Admin statistics.
create or replace function public.hm_account_stats(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'completed_count',   count(*) filter (where status = 'completed'),
    'revenue',           coalesce(sum(price_amount)  filter (where status = 'completed'), 0),
    'cost',              coalesce(sum(cost_amount)   filter (where status = 'completed'), 0),
    'profit',            coalesce(sum(profit_amount) filter (where status = 'completed'), 0),
    'refunded_count',    count(*) filter (where status = 'refunded'),
    'in_progress_count', count(*) filter (where status in ('reserved', 'processing', 'pending_verification'))
  )
  from public.account_orders
  where created_at >= p_from and created_at < p_to;
$$;

-- Only the service role (Edge Functions) may call these.
do $$
declare
  f text;
begin
  foreach f in array array[
    'hm_upsert_user(bigint,text,text,text,text,text)',
    'hm_admin_adjust_balance(uuid,numeric,text,bigint,text)',
    'hm_rate_take(text,integer,integer)',
    'hm_account_log(uuid,text,text)',
    'hm_account_reserve(uuid,text,bigint,text,integer,text,jsonb,numeric,numeric,jsonb)',
    'hm_account_lease(uuid,integer)',
    'hm_account_release(uuid)',
    'hm_account_mark_processing(uuid)',
    'hm_account_mark_pending(uuid,text,text)',
    'hm_account_complete(uuid,text,jsonb)',
    'hm_account_update_credentials(uuid,text)',
    'hm_account_refund(uuid,text,text)',
    'hm_account_stats(timestamptz,timestamptz)'
  ] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on function public.%s from anon, authenticated', f);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function public.%s to service_role', f);
    end if;
  end loop;
end $$;
