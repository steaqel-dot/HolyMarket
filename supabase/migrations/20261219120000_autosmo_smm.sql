-- «Накрутка»: SMM services (Telegram, Instagram, TikTok, YouTube) supplied by
-- AutoSMO (https://autosmo.com/api, API v2).
--
-- Money: the buyer's balance is debited into the order when it is created
-- (the payment), and only then is the order sent to the supplier. Every
-- return of money goes through hm_smm_order_refund, which pays back at most
-- the order price, once.
--
-- AutoSMO has no idempotency key on `add`: a request that timed out may still
-- have created a paid order. Such orders are never resent automatically; they
-- go to `review` and an admin either links the supplier order id or refunds.
--
-- Order states:
--   reserved ─► sending ─► placed ─► completed
--      │           │          ├──► partial   (part refunded: remains)
--      ▼           ▼          └──► canceled  (refunded in full)
--   refunded    refunded / review ─► placed | refunded

-- ------------------------------------------------------------- services
create table if not exists public.smm_services (
  service_id      integer primary key,            -- AutoSMO service id
  name            text not null,
  description     text,
  type            text not null default 'Default',
  category        text not null default '',       -- supplier category
  platform        text not null default 'other',  -- telegram | instagram | tiktok | youtube | other
  rate            numeric(16,6) not null,         -- supplier price per 1000, USD
  min_qty         integer not null,
  max_qty         integer not null,
  refill          boolean not null default false,
  cancel          boolean not null default false,
  available       boolean not null default true,  -- present in the last catalogue sync
  hidden          boolean not null default false, -- not shown to buyers
  disabled        boolean not null default false, -- cannot be ordered
  markup_percent  numeric(8,2),                   -- per-service markup, null = global
  retail_per_1000 numeric(16,4),                  -- fixed retail price per 1000, null = from markup
  synced_at       timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint smm_services_platform check (platform in ('telegram', 'instagram', 'tiktok', 'youtube', 'other')),
  constraint smm_services_qty check (min_qty > 0 and max_qty >= min_qty),
  constraint smm_services_rate check (rate >= 0),
  constraint smm_services_markup check (markup_percent is null or (markup_percent >= 0 and markup_percent <= 1000)),
  constraint smm_services_retail check (retail_per_1000 is null or retail_per_1000 > 0)
);
create index if not exists smm_services_platform_idx on public.smm_services (platform, category, service_id);

drop trigger if exists smm_services_touch on public.smm_services;
create trigger smm_services_touch before update on public.smm_services
  for each row execute function public.hm_touch_updated_at();

-- --------------------------------------------------------------- orders
create table if not exists public.smm_orders (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.users(id) on delete restrict,
  idempotency_key    text not null,
  service_id         integer not null,
  service_name       text not null,
  platform           text not null,
  link               text not null,
  quantity           integer not null,
  rate               numeric(16,6) not null,        -- supplier price per 1000 at order time
  cost_usd           numeric(14,6) not null,        -- expected supplier cost
  price_usd          numeric(14,2) not null,        -- charged to the buyer
  pricing            jsonb not null default '{}',
  status             text not null default 'reserved',
  supplier_order_id  bigint,
  supplier_status    text,
  start_count        integer,
  remains            integer,
  charge             numeric(16,6),                 -- real supplier charge
  refunded_usd       numeric(14,2) not null default 0,
  refill_id          text,
  refill_status      text,
  error_code         text,
  error_message      text,
  attempts           integer not null default 0,
  checked_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  sent_at            timestamptz,
  placed_at          timestamptz,
  completed_at       timestamptz,
  refunded_at        timestamptz,
  constraint smm_orders_status check (status in ('reserved', 'sending', 'placed', 'completed', 'partial', 'canceled', 'refunded', 'review')),
  constraint smm_orders_amounts check (price_usd > 0 and quantity > 0 and refunded_usd >= 0 and refunded_usd <= price_usd),
  constraint smm_orders_idem unique (user_id, idempotency_key)
);
create unique index if not exists smm_orders_supplier_uidx on public.smm_orders (supplier_order_id) where supplier_order_id is not null;
create index if not exists smm_orders_status_idx on public.smm_orders (status, updated_at);
create index if not exists smm_orders_user_idx on public.smm_orders (user_id, created_at desc);

drop trigger if exists smm_orders_touch on public.smm_orders;
create trigger smm_orders_touch before update on public.smm_orders
  for each row execute function public.hm_touch_updated_at();

create table if not exists public.smm_order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.smm_orders(id) on delete cascade,
  status      text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists smm_order_events_order_idx on public.smm_order_events (order_id, id);

create table if not exists public.smm_api_errors (
  id            bigint generated always as identity primary key,
  action        text not null,
  http_status   integer,
  error_kind    text not null,      -- timeout | network | http | parse | config | api
  message       text,
  response_body text,
  order_id      uuid references public.smm_orders(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists smm_api_errors_created_idx on public.smm_api_errors (created_at desc);

-- --------------------------------------------------------- ledger kinds
alter table public.balance_transactions drop constraint if exists balance_tx_kind;
alter table public.balance_transactions add constraint balance_tx_kind
  check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund', 'conversion', 'sms_purchase', 'sms_refund',
                  'rent_purchase', 'rent_refund', 'smm_purchase', 'smm_refund'));

-- ------------------------------------------------------------- settings
-- Sales start switched off: an admin syncs the catalogue, checks prices and
-- turns them on.
insert into public.app_settings (key, value) values
  ('smm.config', '{"enabled": false, "markup_percent": 30, "min_price": 0.05}'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------- RLS/grants
alter table public.smm_services enable row level security;
alter table public.smm_orders enable row level security;
alter table public.smm_order_events enable row level security;
alter table public.smm_api_errors enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.smm_services, public.smm_orders, public.smm_order_events,
      public.smm_api_errors to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- ============================================================ functions

create or replace function public.hm_smm_log(p_order_id uuid, p_status text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.smm_order_events (order_id, status, note) values (p_order_id, p_status, p_note);
$$;

-- Creates the order and debits the buyer in one transaction (the payment).
-- Idempotent per (user, key): a repeat returns the existing order.
create or replace function public.hm_smm_order_create(
  p_user_id uuid, p_idempotency_key text, p_service_id integer, p_service_name text, p_platform text,
  p_link text, p_quantity integer, p_rate numeric, p_cost_usd numeric, p_price_usd numeric, p_pricing jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_order public.smm_orders;
  v_balance numeric(14,2);
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if p_price_usd is null or p_price_usd <= 0 or p_quantity is null or p_quantity <= 0
     or p_link is null or length(p_link) < 4 or length(p_link) > 500 then
    raise exception 'invalid_request' using errcode = 'P0001';
  end if;

  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;

  select * into v_order from public.smm_orders where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', false);
  end if;

  if v_user.is_blocked then
    raise exception 'user_blocked' using errcode = 'P0001';
  end if;
  if v_user.balance < p_price_usd then
    raise exception 'insufficient_funds' using errcode = 'P0001';
  end if;

  insert into public.smm_orders (user_id, idempotency_key, service_id, service_name, platform, link, quantity,
                                 rate, cost_usd, price_usd, pricing)
  values (p_user_id, p_idempotency_key, p_service_id, p_service_name, p_platform, p_link, p_quantity,
          p_rate, p_cost_usd, p_price_usd, coalesce(p_pricing, '{}'))
  returning * into v_order;

  update public.users set balance = balance - p_price_usd where id = p_user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (p_user_id, -p_price_usd, v_balance, 'smm_purchase', 'smm_order', v_order.id, 'smm-buy:' || v_order.id,
          'Накрутка: ' || p_service_name || ', ' || p_quantity || ' шт.');

  perform public.hm_smm_log(v_order.id, 'reserved', 'Оплачено с баланса: $' || p_price_usd);
  return jsonb_build_object('order_id', v_order.id, 'status', 'reserved', 'created', true, 'balance', v_balance);
end $$;

-- Takes the right to send the order to the supplier: reserved -> sending.
-- Only one caller ever gets true, so `add` is called at most once per order.
create or replace function public.hm_smm_order_claim(p_order_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  update public.smm_orders
     set status = 'sending', sent_at = now(), attempts = attempts + 1
   where id = p_order_id and status = 'reserved'
  returning true into v_ok;
  if coalesce(v_ok, false) then
    perform public.hm_smm_log(p_order_id, 'sending', 'Отправляем заказ поставщику');
  end if;
  return coalesce(v_ok, false);
end $$;

-- The supplier accepted the order: sending|review -> placed.
create or replace function public.hm_smm_order_placed(p_order_id uuid, p_supplier_order_id bigint, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.smm_orders;
begin
  select * into v_order from public.smm_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'placed' and v_order.supplier_order_id = p_supplier_order_id then
    return jsonb_build_object('status', 'placed', 'changed', false);
  end if;
  if v_order.status not in ('sending', 'review') or v_order.refunded_at is not null then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if p_supplier_order_id is null or p_supplier_order_id <= 0 then
    raise exception 'invalid_supplier_order' using errcode = 'P0001';
  end if;
  update public.smm_orders
     set status = 'placed', supplier_order_id = p_supplier_order_id, placed_at = now(), error_code = null, error_message = null
   where id = p_order_id;
  perform public.hm_smm_log(p_order_id, 'placed', coalesce(p_note, 'Заказ принят поставщиком: #' || p_supplier_order_id));
  return jsonb_build_object('status', 'placed', 'changed', true);
end $$;

-- The outcome of `add` is unknown (timeout, lost response): sending -> review.
create or replace function public.hm_smm_order_review(p_order_id uuid, p_code text, p_message text)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_ok boolean;
begin
  update public.smm_orders
     set status = 'review', error_code = p_code, error_message = p_message
   where id = p_order_id and status = 'sending'
  returning true into v_ok;
  if coalesce(v_ok, false) then
    perform public.hm_smm_log(p_order_id, 'review', coalesce(p_message, 'Нужна проверка'));
  end if;
  return coalesce(v_ok, false);
end $$;

-- Returns money to the buyer once and closes the order with p_status
-- (refunded | canceled | partial). p_amount null = the whole price; it is
-- capped by the price. p_from: the statuses the caller saw; the refund is
-- skipped if the order moved on meanwhile.
create or replace function public.hm_smm_order_refund(
  p_order_id uuid, p_amount numeric, p_status text, p_code text, p_message text, p_from text[]
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.smm_orders;
  v_amount numeric(14,2);
  v_balance numeric(14,2);
begin
  if p_status not in ('refunded', 'canceled', 'partial') then
    raise exception 'invalid_status' using errcode = 'P0001';
  end if;
  select * into v_order from public.smm_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.refunded_at is not null or v_order.status in ('completed', 'refunded', 'canceled', 'partial') then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;
  if p_from is not null and not (v_order.status = any(p_from)) then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;

  v_amount := least(coalesce(p_amount, v_order.price_usd), v_order.price_usd);
  if v_amount < 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  v_amount := floor(v_amount * 100) / 100;

  if v_amount > 0 then
    perform 1 from public.users where id = v_order.user_id for update;
    update public.users set balance = balance + v_amount where id = v_order.user_id returning balance into v_balance;
    insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                             idempotency_key, comment)
    values (v_order.user_id, v_amount, v_balance, 'smm_refund', 'smm_order', v_order.id, 'smm-refund:' || v_order.id,
            case when p_status = 'partial' then 'Частичный возврат: ' else 'Возврат: ' end || v_order.service_name
            || coalesce(' — ' || p_message, ''));
  end if;

  update public.smm_orders
     set status = p_status, refunded_usd = v_amount, refunded_at = now(),
         completed_at = case when p_status = 'partial' then now() else completed_at end,
         error_code = coalesce(p_code, error_code), error_message = coalesce(p_message, error_message)
   where id = p_order_id;
  perform public.hm_smm_log(p_order_id, p_status, 'Возвращено покупателю: $' || v_amount || coalesce(' · ' || p_message, ''));
  return jsonb_build_object('refunded', v_amount > 0, 'amount', v_amount, 'status', p_status, 'balance', v_balance);
end $$;

-- Delivered in full: placed -> completed. Idempotent; never after a refund.
create or replace function public.hm_smm_order_complete(p_order_id uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.smm_orders;
begin
  select * into v_order from public.smm_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('status', 'completed', 'changed', false);
  end if;
  if v_order.status <> 'placed' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update public.smm_orders set status = 'completed', completed_at = now() where id = p_order_id;
  perform public.hm_smm_log(p_order_id, 'completed', coalesce(p_note, 'Выполнено'));
  return jsonb_build_object('status', 'completed', 'changed', true);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_smm_log(uuid,text,text)',
    'hm_smm_order_create(uuid,text,integer,text,text,text,integer,numeric,numeric,numeric,jsonb)',
    'hm_smm_order_claim(uuid)',
    'hm_smm_order_placed(uuid,bigint,text)',
    'hm_smm_order_review(uuid,text,text)',
    'hm_smm_order_refund(uuid,numeric,text,text,text,text[])',
    'hm_smm_order_complete(uuid,text)'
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
