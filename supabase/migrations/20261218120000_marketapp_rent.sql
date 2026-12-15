-- Rent of Telegram anonymous numbers, usernames and gifts through Marketapp
-- (https://api.marketapp.org/docs/).
--
-- How a rent works: Marketapp builds a TON transaction, the shop's rent
-- wallet (the wallet the API token was issued for) signs and sends it, and
-- the NFT is rented by that wallet. The buyer gets access: login codes for a
-- number, a Fragment connection for a username, display in Telegram for a gift.
--
-- Money: the buyer's balance is reserved (debited into the order) when the
-- order is created, so it cannot be spent twice while the transaction is in
-- flight. The order is completed only after Marketapp shows the rent in
-- /v1/rent/my-rented/; any failure returns the reserve exactly once.
--
-- Order states:
--   reserved ─► sending ─► sent ─► completed
--      │           │         │
--      ▼           ▼         ▼
--   refunded   refunded   review (admin decides: refund or complete)

-- -------------------------------------------------------------- rentals
create table if not exists public.rentals (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.users(id) on delete restrict,
  category           text not null,
  nft_address        text not null,
  nft_name           text not null,
  image_url          text,
  attributes         jsonb not null default '[]',
  status             text not null default 'active',
  started_at         timestamptz not null default now(),
  end_time           timestamptz not null,
  total_days         integer not null,
  login_code_enabled boolean not null default false,
  notified_3d        boolean not null default false,
  notified_1d        boolean not null default false,
  ended_at           timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint rentals_category check (category in ('numbers', 'usernames', 'gifts')),
  constraint rentals_status check (status in ('active', 'ended', 'ended_early'))
);
create unique index if not exists rentals_active_nft_uidx on public.rentals (nft_address) where status = 'active';
create index if not exists rentals_user_idx on public.rentals (user_id, created_at desc);
create index if not exists rentals_end_idx on public.rentals (status, end_time);

drop trigger if exists rentals_touch on public.rentals;
create trigger rentals_touch before update on public.rentals
  for each row execute function public.hm_touch_updated_at();

-- --------------------------------------------------------------- orders
create table if not exists public.rent_orders (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.users(id) on delete restrict,
  idempotency_key     text not null,
  kind                text not null,              -- rent | extend
  rental_id           uuid references public.rentals(id),
  category            text not null,
  nft_address         text not null,
  nft_name            text not null,
  image_url           text,
  attributes          jsonb not null default '[]',
  days                integer not null,
  price_per_day_nano  numeric(30,0) not null,     -- supplier price per day, nanoGRAM
  cost_nano           numeric(30,0) not null,     -- sum of the transaction messages, nanoGRAM
  ton_usd             numeric(18,8) not null,     -- GRAM/USD rate used
  cost_usd            numeric(14,4) not null,     -- purchase cost (incl. network fee estimate)
  price_usd           numeric(14,2) not null,     -- charged to the buyer
  pricing_rule        jsonb not null default '{}',
  status              text not null default 'reserved',
  tx                  jsonb,                      -- transaction built by Marketapp
  valid_until         timestamptz,
  wallet_seqno        bigint,                     -- seqno the transfer was signed with
  msg_hash            text,                       -- hash of the external message
  end_time_before     timestamptz,                -- extend: end before the extension
  end_time            timestamptz,                -- end of the rent once confirmed
  error_code          text,
  error_message       text,
  attempts            integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz,
  completed_at        timestamptz,
  refunded_at         timestamptz,
  constraint rent_orders_kind check (kind in ('rent', 'extend')),
  constraint rent_orders_category check (category in ('numbers', 'usernames', 'gifts')),
  constraint rent_orders_status check (status in ('reserved', 'sending', 'sent', 'completed', 'refunded', 'review')),
  constraint rent_orders_amounts check (cost_nano > 0 and price_usd > 0 and days > 0),
  constraint rent_orders_idem unique (user_id, idempotency_key)
);
-- One payment in flight per NFT.
create unique index if not exists rent_orders_inflight_uidx on public.rent_orders (nft_address)
  where status in ('reserved', 'sending', 'sent', 'review');
create index if not exists rent_orders_status_idx on public.rent_orders (status, updated_at);
create index if not exists rent_orders_user_idx on public.rent_orders (user_id, created_at desc);

drop trigger if exists rent_orders_touch on public.rent_orders;
create trigger rent_orders_touch before update on public.rent_orders
  for each row execute function public.hm_touch_updated_at();

create table if not exists public.rent_order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.rent_orders(id) on delete cascade,
  status      text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists rent_order_events_order_idx on public.rent_order_events (order_id, id);

create table if not exists public.rent_api_errors (
  id            bigint generated always as identity primary key,
  method        text not null,
  endpoint      text not null,
  http_status   integer,
  error_kind    text not null,      -- timeout | network | http | parse | config | wallet
  error_code    text,
  message       text,
  response_body text,
  order_id      uuid references public.rent_orders(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists rent_api_errors_created_idx on public.rent_api_errors (created_at desc);

-- The rent wallet signs one transfer at a time (seqno). Singleton lease.
create table if not exists public.rent_wallet_lock (
  id           integer primary key default 1,
  holder       text,
  locked_until timestamptz not null default 'epoch',
  pending_seqno bigint,                 -- last seqno signed and sent
  pending_until timestamptz,            -- that message's validUntil
  constraint rent_wallet_lock_single check (id = 1)
);
insert into public.rent_wallet_lock (id) values (1) on conflict (id) do nothing;

-- --------------------------------------------------------- ledger kinds
alter table public.balance_transactions drop constraint if exists balance_tx_kind;
alter table public.balance_transactions add constraint balance_tx_kind
  check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund', 'conversion', 'sms_purchase', 'sms_refund',
                  'rent_purchase', 'rent_refund'));

-- ------------------------------------------------------------- settings
insert into public.app_settings (key, value) values
  ('rent.config', '{"categories": {"numbers": {"enabled": false, "min_days": null, "max_days": null},
                                    "usernames": {"enabled": false, "min_days": null, "max_days": null},
                                    "gifts": {"enabled": false, "min_days": null, "max_days": null}},
                    "catalog_ttl_seconds": 60}'::jsonb),
  ('rent.pricing', '{"numbers": {"markup_percent": 15, "min_markup": 0.5, "max_markup": 100},
                     "usernames": {"markup_percent": 15, "min_markup": 0.5, "max_markup": 100},
                     "gifts": {"markup_percent": 15, "min_markup": 0.5, "max_markup": 100}}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------- RLS/grants
alter table public.rentals enable row level security;
alter table public.rent_orders enable row level security;
alter table public.rent_order_events enable row level security;
alter table public.rent_api_errors enable row level security;
alter table public.rent_wallet_lock enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.rentals, public.rent_orders, public.rent_order_events,
      public.rent_api_errors, public.rent_wallet_lock to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- ============================================================ functions

create or replace function public.hm_rent_log(p_order_id uuid, p_status text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.rent_order_events (order_id, status, note) values (p_order_id, p_status, p_note);
$$;

-- Creates the order and reserves the buyer's money in one transaction.
-- Idempotent per (user, key): a repeat returns the existing order.
create or replace function public.hm_rent_order_create(
  p_user_id uuid, p_idempotency_key text, p_kind text, p_rental_id uuid,
  p_category text, p_nft_address text, p_nft_name text, p_image_url text, p_attributes jsonb,
  p_days integer, p_price_per_day_nano numeric, p_cost_nano numeric, p_ton_usd numeric,
  p_cost_usd numeric, p_price_usd numeric, p_pricing_rule jsonb, p_tx jsonb, p_valid_until timestamptz
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_order public.rent_orders;
  v_rental public.rentals;
  v_balance numeric(14,2);
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if p_kind not in ('rent', 'extend') or p_category not in ('numbers', 'usernames', 'gifts') then
    raise exception 'invalid_request' using errcode = 'P0001';
  end if;
  if p_price_usd is null or p_price_usd <= 0 or p_cost_nano is null or p_cost_nano <= 0 or p_days is null or p_days <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;

  select * into v_order from public.rent_orders where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', false);
  end if;

  if v_user.is_blocked then
    raise exception 'user_blocked' using errcode = 'P0001';
  end if;

  if p_kind = 'extend' then
    select * into v_rental from public.rentals where id = p_rental_id for update;
    if not found or v_rental.user_id <> p_user_id or v_rental.status <> 'active' or v_rental.nft_address <> p_nft_address then
      raise exception 'rental_not_found' using errcode = 'P0001';
    end if;
  else
    if exists (select 1 from public.rentals where nft_address = p_nft_address and status = 'active') then
      raise exception 'already_rented' using errcode = 'P0001';
    end if;
  end if;

  if exists (select 1 from public.rent_orders where nft_address = p_nft_address and status in ('reserved', 'sending', 'sent', 'review')) then
    raise exception 'in_progress' using errcode = 'P0001';
  end if;

  if v_user.balance < p_price_usd then
    raise exception 'insufficient_funds' using errcode = 'P0001';
  end if;

  insert into public.rent_orders (user_id, idempotency_key, kind, rental_id, category, nft_address, nft_name, image_url,
                                  attributes, days, price_per_day_nano, cost_nano, ton_usd, cost_usd, price_usd,
                                  pricing_rule, tx, valid_until, end_time_before)
  values (p_user_id, p_idempotency_key, p_kind, p_rental_id, p_category, p_nft_address, p_nft_name, p_image_url,
          coalesce(p_attributes, '[]'), p_days, p_price_per_day_nano, p_cost_nano, p_ton_usd, p_cost_usd, p_price_usd,
          coalesce(p_pricing_rule, '{}'), p_tx, p_valid_until, v_rental.end_time)
  returning * into v_order;

  update public.users set balance = balance - p_price_usd where id = p_user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (p_user_id, -p_price_usd, v_balance, 'rent_purchase', 'rent_order', v_order.id, 'rent-buy:' || v_order.id,
          case when p_kind = 'extend' then 'Продление аренды: ' else 'Аренда: ' end || p_nft_name || ', ' || p_days || ' дн.');

  perform public.hm_rent_log(v_order.id, 'reserved', 'Сумма зарезервирована: $' || p_price_usd);
  return jsonb_build_object('order_id', v_order.id, 'status', 'reserved', 'created', true, 'balance', v_balance);
end $$;

-- Returns the reserve once and closes the order as refunded.
-- Never touches a completed order. p_from: the statuses the caller saw; the
-- refund is skipped if the order moved on meanwhile (e.g. it was just sent).
create or replace function public.hm_rent_order_refund(p_order_id uuid, p_code text, p_message text, p_from text[])
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.rent_orders;
  v_balance numeric(14,2);
begin
  select * into v_order from public.rent_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('refunded', false, 'status', 'completed');
  end if;
  if v_order.refunded_at is not null then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;
  if p_from is not null and not (v_order.status = any(p_from)) then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;

  perform 1 from public.users where id = v_order.user_id for update;
  update public.users set balance = balance + v_order.price_usd where id = v_order.user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (v_order.user_id, v_order.price_usd, v_balance, 'rent_refund', 'rent_order', v_order.id,
          'rent-refund:' || v_order.id, 'Возврат: ' || v_order.nft_name || ' — ' || coalesce(p_message, 'аренда не оформлена'));
  update public.rent_orders
     set status = 'refunded', refunded_at = now(), error_code = coalesce(p_code, error_code),
         error_message = coalesce(p_message, error_message)
   where id = p_order_id;
  perform public.hm_rent_log(p_order_id, 'refunded', 'Возвращено покупателю: $' || v_order.price_usd || coalesce(' · ' || p_message, ''));
  return jsonb_build_object('refunded', true, 'status', 'refunded', 'balance', v_balance);
end $$;

-- Marks the order completed once Marketapp shows the rent, and creates or
-- extends the buyer's rental. Idempotent.
create or replace function public.hm_rent_order_complete(p_order_id uuid, p_end_time timestamptz, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.rent_orders;
  v_rental_id uuid;
begin
  select * into v_order from public.rent_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'rental_id', v_order.rental_id, 'changed', false);
  end if;
  if v_order.status = 'refunded' then
    -- Money already returned: never deliver on top of a refund.
    raise exception 'already_refunded' using errcode = 'P0001';
  end if;
  if p_end_time is null or p_end_time <= now() then
    raise exception 'invalid_end_time' using errcode = 'P0001';
  end if;

  if v_order.kind = 'extend' then
    update public.rentals
       set end_time = greatest(end_time, p_end_time), total_days = total_days + v_order.days,
           notified_3d = false, notified_1d = false
     where id = v_order.rental_id
    returning id into v_rental_id;
  else
    insert into public.rentals (user_id, category, nft_address, nft_name, image_url, attributes, end_time, total_days)
    values (v_order.user_id, v_order.category, v_order.nft_address, v_order.nft_name, v_order.image_url,
            v_order.attributes, p_end_time, v_order.days)
    returning id into v_rental_id;
  end if;

  update public.rent_orders
     set status = 'completed', completed_at = now(), end_time = p_end_time, rental_id = v_rental_id
   where id = p_order_id;
  perform public.hm_rent_log(p_order_id, 'completed', coalesce(p_note, 'Аренда подтверждена Marketapp'));
  return jsonb_build_object('status', 'completed', 'rental_id', v_rental_id, 'changed', true);
end $$;

-- Wallet lease: only one holder signs with the rent wallet at a time.
create or replace function public.hm_rent_wallet_acquire(p_holder text, p_seconds integer)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  update public.rent_wallet_lock
     set holder = p_holder, locked_until = now() + make_interval(secs => p_seconds)
   where id = 1 and (locked_until < now() or holder = p_holder)
  returning true into v_ok;
  return coalesce(v_ok, false);
end $$;

create or replace function public.hm_rent_wallet_release(p_holder text)
returns void language sql security definer set search_path = public as $$
  update public.rent_wallet_lock set holder = null, locked_until = 'epoch' where id = 1 and holder = p_holder;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_rent_log(uuid,text,text)',
    'hm_rent_order_create(uuid,text,text,uuid,text,text,text,text,jsonb,integer,numeric,numeric,numeric,numeric,numeric,jsonb,jsonb,timestamptz)',
    'hm_rent_order_refund(uuid,text,text,text[])',
    'hm_rent_order_complete(uuid,timestamptz,text)',
    'hm_rent_wallet_acquire(text,integer)',
    'hm_rent_wallet_release(text)'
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
