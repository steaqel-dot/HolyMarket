-- Telegram Stars and Telegram Premium bought on fragment.com for a buyer.
--
-- The buyer pays from the existing HolyMarket balance (USD). The order is
-- created and the money reserved in one transaction (hm_frag_order_create);
-- the server then buys on Fragment from the shop wallet (the same wallet that
-- pays Marketapp rents, serialised by rent_wallet_lock) and completes the
-- order only after the payment transaction is seen succeeding on chain.
-- Any failure before payment returns the reserve once (hm_frag_order_refund).
--
-- Statuses:
--   reserved    money reserved, not yet processed
--   processing  claimed by a worker (lease), talking to Fragment
--   sending     payment signed and broadcast; waiting for the chain
--   manual      waiting for the admin (auto-buy off, Fragment login expired,
--               KYC, price above the cap...). Money stays reserved.
--   review      the wallet sent something but the payment could not be
--               confirmed: the admin checks the wallet and decides
--   completed   paid on Fragment (or delivered by the admin by hand)
--   refunded    money returned to the buyer

create table if not exists public.fragment_orders (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.users(id),
  idempotency_key   text not null,
  kind              text not null,               -- stars | premium
  recipient         text not null,               -- Telegram username, without @
  recipient_name    text,                        -- name Fragment showed for it
  quantity          integer not null,            -- stars, or months of Premium
  price_usd         numeric(14,2) not null,      -- charged to the buyer
  cost_usd_est      numeric(14,4) not null,      -- expected Fragment cost at order time
  kzt_per_usd       numeric(14,4),               -- rate shown to the buyer
  pricing           jsonb not null default '{}',
  status            text not null default 'reserved',
  pay_method        text,                        -- ton | usdt
  fragment_req_id   text,
  pay_units         numeric(30,0),               -- nanoGRAM or USD₮ units actually sent
  pay_usd           numeric(14,4),               -- what the payment cost in USD
  tx                jsonb,                       -- transaction Fragment built (no secrets)
  valid_until       timestamptz,
  wallet_seqno      bigint,
  msg_hash          text,
  chain_tx          text,                        -- hash of the wallet transaction that paid
  lease_until       timestamptz,
  error_code        text,
  error_message     text,
  admin_note        text,
  attempts          integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  sent_at           timestamptz,
  completed_at      timestamptz,
  refunded_at       timestamptz,
  constraint fragment_orders_kind check (kind in ('stars', 'premium')),
  constraint fragment_orders_status check (status in ('reserved', 'processing', 'sending', 'manual', 'review', 'completed', 'refunded')),
  constraint fragment_orders_amounts check (price_usd > 0 and quantity > 0),
  constraint fragment_orders_recipient check (recipient ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$'),
  constraint fragment_orders_idem unique (user_id, idempotency_key)
);
create index if not exists fragment_orders_status_idx on public.fragment_orders (status, updated_at);
create index if not exists fragment_orders_user_idx on public.fragment_orders (user_id, created_at desc);

drop trigger if exists fragment_orders_touch on public.fragment_orders;
create trigger fragment_orders_touch before update on public.fragment_orders
  for each row execute function public.hm_touch_updated_at();

create table if not exists public.fragment_order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.fragment_orders(id) on delete cascade,
  status      text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists fragment_order_events_order_idx on public.fragment_order_events (order_id, id);
create index if not exists fragment_order_events_created_idx on public.fragment_order_events (created_at desc);

create table if not exists public.fragment_api_errors (
  id            bigint generated always as identity primary key,
  method        text not null,
  error_kind    text not null,      -- session | kyc | fragment | temp | wallet | chain | login
  message       text,
  order_id      uuid references public.fragment_orders(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists fragment_api_errors_created_idx on public.fragment_api_errors (created_at desc);

-- --------------------------------------------------------- ledger kinds
alter table public.balance_transactions drop constraint if exists balance_tx_kind;
alter table public.balance_transactions add constraint balance_tx_kind
  check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund', 'conversion', 'sms_purchase', 'sms_refund',
                  'rent_purchase', 'rent_refund', 'smm_purchase', 'smm_refund', 'fragment_purchase', 'fragment_refund'));

-- ------------------------------------------------------------- settings
-- Prices are in USD (the shop's accounting currency). cost_* is what Fragment
-- is expected to charge; the sale price is cost × (1 + markup). The order is
-- never paid on Fragment above cost × (1 + max_slippage_percent).
insert into public.app_settings (key, value) values
  ('fragment.config', '{
     "auto": "off",
     "pay": "usdt",
     "max_slippage_percent": 5,
     "kzt_per_usd": null,
     "stars": {"enabled": false, "min": 50, "max": 10000, "presets": [50, 100, 250, 500, 1000, 2500],
               "cost_per_star_usd": 0.015, "markup_percent": 15, "daily_limit": 100000},
     "premium": {"enabled": false, "markup_percent": 15, "daily_limit": 20,
                 "periods": {"3": {"enabled": true, "cost_usd": 11.99},
                             "6": {"enabled": true, "cost_usd": 15.99},
                             "12": {"enabled": true, "cost_usd": 28.99}}}
   }'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------- RLS/grants
alter table public.fragment_orders enable row level security;
alter table public.fragment_order_events enable row level security;
alter table public.fragment_api_errors enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.fragment_orders, public.fragment_order_events,
      public.fragment_api_errors to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- ============================================================ functions

create or replace function public.hm_frag_log(p_order_id uuid, p_status text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.fragment_order_events (order_id, status, note) values (p_order_id, p_status, p_note);
$$;

-- Creates the order and reserves the buyer's money in one transaction.
-- Idempotent per (user, key): a repeat returns the existing order.
create or replace function public.hm_frag_order_create(
  p_user_id uuid, p_idempotency_key text, p_kind text, p_recipient text, p_quantity integer,
  p_price_usd numeric, p_cost_usd numeric, p_kzt_per_usd numeric, p_pricing jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_order public.fragment_orders;
  v_balance numeric(14,2);
  v_what text;
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if p_kind not in ('stars', 'premium') or p_recipient is null or p_recipient !~ '^[A-Za-z][A-Za-z0-9_]{3,31}$' then
    raise exception 'invalid_request' using errcode = 'P0001';
  end if;
  if p_price_usd is null or p_price_usd <= 0 or p_quantity is null or p_quantity <= 0 or p_cost_usd is null or p_cost_usd <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;

  select * into v_order from public.fragment_orders where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', false);
  end if;

  if v_user.is_blocked then
    raise exception 'user_blocked' using errcode = 'P0001';
  end if;
  if v_user.balance < p_price_usd then
    raise exception 'insufficient_funds' using errcode = 'P0001';
  end if;

  insert into public.fragment_orders (user_id, idempotency_key, kind, recipient, quantity, price_usd, cost_usd_est,
                                      kzt_per_usd, pricing)
  values (p_user_id, p_idempotency_key, p_kind, p_recipient, p_quantity, p_price_usd, p_cost_usd, p_kzt_per_usd,
          coalesce(p_pricing, '{}'))
  returning * into v_order;

  v_what := case when p_kind = 'stars' then p_quantity || ' Stars' else 'Telegram Premium, ' || p_quantity || ' мес.' end;
  update public.users set balance = balance - p_price_usd where id = p_user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (p_user_id, -p_price_usd, v_balance, 'fragment_purchase', 'fragment_order', v_order.id,
          'frag-buy:' || v_order.id, v_what || ' для @' || p_recipient);

  perform public.hm_frag_log(v_order.id, 'reserved', 'Сумма зарезервирована: $' || p_price_usd);
  return jsonb_build_object('order_id', v_order.id, 'status', 'reserved', 'created', true, 'balance', v_balance);
end $$;

-- Takes the order for processing if it is in one of p_from and nobody holds
-- its lease. Only one worker processes an order at a time.
create or replace function public.hm_frag_order_claim(p_order_id uuid, p_from text[], p_seconds integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  update public.fragment_orders
     set status = 'processing', lease_until = now() + make_interval(secs => p_seconds), attempts = attempts + 1
   where id = p_order_id and status = any(p_from) and (lease_until is null or lease_until < now())
  returning true into v_ok;
  return coalesce(v_ok, false);
end $$;

-- Returns the reserve once and closes the order as refunded.
-- Never touches a completed order; skipped if the order left p_from meanwhile.
create or replace function public.hm_frag_order_refund(p_order_id uuid, p_code text, p_message text, p_from text[])
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.fragment_orders;
  v_balance numeric(14,2);
begin
  select * into v_order from public.fragment_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' or v_order.refunded_at is not null then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;
  if p_from is not null and not (v_order.status = any(p_from)) then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;

  perform 1 from public.users where id = v_order.user_id for update;
  update public.users set balance = balance + v_order.price_usd where id = v_order.user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (v_order.user_id, v_order.price_usd, v_balance, 'fragment_refund', 'fragment_order', v_order.id,
          'frag-refund:' || v_order.id,
          'Возврат: ' || case when v_order.kind = 'stars' then v_order.quantity || ' Stars' else 'Premium ' || v_order.quantity || ' мес.' end
          || ' — ' || coalesce(p_message, 'заказ не выполнен'));
  update public.fragment_orders
     set status = 'refunded', refunded_at = now(), lease_until = null,
         error_code = coalesce(p_code, error_code), error_message = coalesce(p_message, error_message)
   where id = p_order_id;
  perform public.hm_frag_log(p_order_id, 'refunded', 'Возвращено покупателю: $' || v_order.price_usd || coalesce(' · ' || p_message, ''));
  return jsonb_build_object('refunded', true, 'status', 'refunded', 'balance', v_balance);
end $$;

-- Marks the order completed. Never over a refund. Idempotent.
create or replace function public.hm_frag_order_complete(p_order_id uuid, p_from text[], p_chain_tx text, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.fragment_orders;
begin
  select * into v_order from public.fragment_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'changed', false);
  end if;
  if v_order.status = 'refunded' then
    raise exception 'already_refunded' using errcode = 'P0001';
  end if;
  if p_from is not null and not (v_order.status = any(p_from)) then
    return jsonb_build_object('status', v_order.status, 'changed', false);
  end if;
  update public.fragment_orders
     set status = 'completed', completed_at = now(), lease_until = null, chain_tx = coalesce(p_chain_tx, chain_tx)
   where id = p_order_id;
  perform public.hm_frag_log(p_order_id, 'completed', coalesce(p_note, 'Оплачено на Fragment'));
  return jsonb_build_object('status', 'completed', 'changed', true);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_frag_log(uuid,text,text)',
    'hm_frag_order_create(uuid,text,text,text,integer,numeric,numeric,numeric,jsonb)',
    'hm_frag_order_claim(uuid,text[],integer)',
    'hm_frag_order_refund(uuid,text,text,text[])',
    'hm_frag_order_complete(uuid,text[],text,text)'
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
