-- SMS activations through SMS4You (https://docs.sms4you.org).
--
-- Stage 1: technical integration only. Sales to buyers are OFF: the setting
-- app_settings['sms.config'].sales_enabled must be true before any buyer
-- balance can be charged, and hm_sms_order_create enforces that in the same
-- transaction. Until then only admin test orders exist (mode = 'test'),
-- paid from the SMS4You account balance, never from a buyer balance.
--
-- Order states (ours; the supplier's raw status is kept in provider_status):
--   creating ──► waiting ──► received ──► completed
--      │            │  ▲         │ ▲
--      │            │  └─ retrying_sms
--      ▼            ▼            ▼
--    failed     cancelled / expired
-- `failed` = the supplier refused to create the activation.
-- A charged (retail) order is refunded exactly once when it ends in
-- failed / cancelled / expired: SMS4You returns the money for numbers that
-- got no code, so the buyer gets theirs back too.

-- --------------------------------------------------------- providers
create table if not exists public.sms_providers (
  code        text primary key,
  name        text not null,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now()
);
insert into public.sms_providers (code, name) values ('sms4you', 'SMS4You') on conflict (code) do nothing;

-- ----------------------------------------------------------- catalog
create table if not exists public.sms_countries (
  provider     text not null references public.sms_providers(code),
  country_id   integer not null,          -- supplier id
  name         text not null,
  slug         text,
  iso2         text,
  phone_code   text,
  disabled     boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (provider, country_id)
);

create table if not exists public.sms_services (
  provider     text not null references public.sms_providers(code),
  service_id   integer not null,          -- supplier id
  name         text not null,
  ident        text,
  slug         text,
  disabled     boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (provider, service_id)
);
create index if not exists sms_services_name_idx on public.sms_services (provider, lower(name));

-- ------------------------------------------------------------ orders
create table if not exists public.sms_orders (
  id                 uuid primary key default gen_random_uuid(),
  provider           text not null references public.sms_providers(code),
  user_id            uuid not null references public.users(id) on delete restrict,
  idempotency_key    text not null,
  mode               text not null,                 -- test (admin, supplier money) | retail (buyer pays)
  charged            boolean not null default false, -- buyer balance was debited
  activation_id      text,                           -- supplier activation UUID
  service_id         integer not null,
  country_id         integer not null,
  service_name       text,
  country_name       text,
  phone_number       text,
  verification_type  text not null default 'sms',
  status             text not null default 'creating',
  provider_status    text,
  cost_usd           numeric(14,4) not null,         -- supplier price we agreed to pay
  supplier_cost_usd  numeric(14,4),                  -- cost reported by the supplier
  price_usd          numeric(14,2) not null,         -- retail price (charged only in retail mode)
  pricing_rule       jsonb not null default '{}',
  can_retry_sms      boolean not null default false,
  expires_at         timestamptz,
  cancel_available_at timestamptz,
  error_code         text,
  error_message      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  finished_at        timestamptz,
  refunded_at        timestamptz,
  constraint sms_orders_mode check (mode in ('test', 'retail')),
  constraint sms_orders_status check (status in ('creating', 'waiting', 'received', 'retrying_sms', 'completed', 'cancelled', 'expired', 'failed')),
  constraint sms_orders_amounts check (cost_usd > 0 and price_usd > 0),
  constraint sms_orders_charged check (charged = false or mode = 'retail'),
  constraint sms_orders_idem unique (user_id, idempotency_key)
);
create unique index if not exists sms_orders_activation_uidx on public.sms_orders (provider, activation_id) where activation_id is not null;
create index if not exists sms_orders_status_idx on public.sms_orders (status, updated_at);
create index if not exists sms_orders_user_idx on public.sms_orders (user_id, created_at desc);

drop trigger if exists sms_orders_touch on public.sms_orders;
create trigger sms_orders_touch before update on public.sms_orders
  for each row execute function public.hm_touch_updated_at();

create table if not exists public.sms_messages (
  id                  bigint generated always as identity primary key,
  order_id            uuid not null references public.sms_orders(id) on delete cascade,
  provider_message_id text not null,
  code                text,
  text                text,
  sender              text,
  received_at         timestamptz,
  source              text not null,               -- webhook | poll
  created_at          timestamptz not null default now(),
  constraint sms_messages_uniq unique (order_id, provider_message_id)
);

create table if not exists public.sms_order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.sms_orders(id) on delete cascade,
  kind        text not null,                       -- created | status | sms | refund | action | error
  status      text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists sms_order_events_order_idx on public.sms_order_events (order_id, id);

-- ---------------------------------------------------------- webhooks
create table if not exists public.sms_webhook_deliveries (
  delivery_id   text primary key,                  -- X-Sms4you-Delivery
  provider      text not null default 'sms4you',
  event         text not null,
  payload       jsonb not null,
  status        text not null default 'received',  -- received | processed | ignored | failed
  error         text,
  attempts      integer not null default 1,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz
);
create index if not exists sms_webhook_deliveries_time_idx on public.sms_webhook_deliveries (received_at desc);

-- -------------------------------------------------------- error log
create table if not exists public.sms_api_errors (
  id            bigint generated always as identity primary key,
  provider      text not null default 'sms4you',
  method        text not null,
  endpoint      text not null,
  http_status   integer,
  error_kind    text not null,      -- timeout | network | http | parse | config | rate_limited
  error_code    text,               -- supplier error.code, e.g. cancel_too_early
  message       text,
  response_body text,
  order_id      uuid references public.sms_orders(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists sms_api_errors_created_idx on public.sms_api_errors (created_at desc);

-- ------------------------------------------------- ledger kinds
alter table public.balance_transactions drop constraint if exists balance_tx_kind;
alter table public.balance_transactions add constraint balance_tx_kind
  check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund', 'conversion', 'sms_purchase', 'sms_refund'));

-- --------------------------------------------------------- settings
insert into public.app_settings (key, value) values
  ('sms.config', '{"sales_enabled": false}'::jsonb),
  ('sms.pricing', '{"markup_percent": 30, "min_markup": 0.05, "max_markup": 5}'::jsonb)
on conflict (key) do nothing;

-- --------------------------------------------------------- RLS/grants
alter table public.sms_providers enable row level security;
alter table public.sms_countries enable row level security;
alter table public.sms_services enable row level security;
alter table public.sms_orders enable row level security;
alter table public.sms_messages enable row level security;
alter table public.sms_order_events enable row level security;
alter table public.sms_webhook_deliveries enable row level security;
alter table public.sms_api_errors enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.sms_providers, public.sms_countries, public.sms_services,
      public.sms_orders, public.sms_messages, public.sms_order_events, public.sms_webhook_deliveries,
      public.sms_api_errors to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- ===================================================== functions

create or replace function public.hm_sms_log(p_order_id uuid, p_kind text, p_status text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.sms_order_events (order_id, kind, status, note) values (p_order_id, p_kind, p_status, p_note);
$$;

-- Creates the order row before the supplier is called. Retail orders debit
-- the buyer in the same transaction, and only while sales are enabled.
-- Idempotent per (user, key).
create or replace function public.hm_sms_order_create(
  p_user_id uuid, p_idempotency_key text, p_mode text,
  p_service_id integer, p_country_id integer, p_service_name text, p_country_name text,
  p_cost numeric, p_price numeric, p_pricing_rule jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user public.users;
  v_order public.sms_orders;
  v_balance numeric(14,2);
  v_sales boolean;
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 100 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  if p_mode not in ('test', 'retail') then
    raise exception 'invalid_mode' using errcode = 'P0001';
  end if;
  if p_cost is null or p_cost <= 0 or p_price is null or p_price <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  select * into v_user from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0001';
  end if;

  select * into v_order from public.sms_orders where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', false);
  end if;

  if exists (select 1 from public.sms_services where provider = 'sms4you' and service_id = p_service_id and disabled)
     or exists (select 1 from public.sms_countries where provider = 'sms4you' and country_id = p_country_id and disabled) then
    raise exception 'disabled' using errcode = 'P0001';
  end if;

  if p_mode = 'retail' then
    select coalesce((value->>'sales_enabled')::boolean, false) into v_sales from public.app_settings where key = 'sms.config';
    if not coalesce(v_sales, false) then
      raise exception 'sales_disabled' using errcode = 'P0001';
    end if;
    if v_user.is_blocked then
      raise exception 'user_blocked' using errcode = 'P0001';
    end if;
    if p_price < p_cost then
      raise exception 'invalid_amount' using errcode = 'P0001';
    end if;
    if v_user.balance < p_price then
      raise exception 'insufficient_funds' using errcode = 'P0001';
    end if;
  end if;

  insert into public.sms_orders (provider, user_id, idempotency_key, mode, charged, service_id, country_id,
                                 service_name, country_name, cost_usd, price_usd, pricing_rule)
  values ('sms4you', p_user_id, p_idempotency_key, p_mode, p_mode = 'retail', p_service_id, p_country_id,
          p_service_name, p_country_name, p_cost, p_price, coalesce(p_pricing_rule, '{}'))
  returning * into v_order;

  if p_mode = 'retail' then
    update public.users set balance = balance - p_price where id = p_user_id returning balance into v_balance;
    insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                             idempotency_key, comment)
    values (p_user_id, -p_price, v_balance, 'sms_purchase', 'sms_order', v_order.id, 'sms-buy:' || v_order.id,
            'Номер для SMS: ' || coalesce(p_service_name, '') || ', ' || coalesce(p_country_name, ''));
  end if;

  perform public.hm_sms_log(v_order.id, 'created', 'creating',
    case when p_mode = 'retail' then 'Списано с баланса покупателя: $' || p_price
         else 'Тестовый заказ: оплата с баланса SMS4You, покупатель не платит' end);
  return jsonb_build_object('order_id', v_order.id, 'status', 'creating', 'created', true, 'balance', v_balance);
end $$;

-- Refund of a charged order. Idempotent: the ledger key makes a second call a no-op.
create or replace function public.hm_sms_order_refund(p_order_id uuid, p_status text, p_code text, p_message text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.sms_orders;
  v_balance numeric(14,2);
begin
  if p_status not in ('failed', 'cancelled', 'expired') then
    raise exception 'invalid_status' using errcode = 'P0001';
  end if;
  select * into v_order from public.sms_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('refunded', false, 'status', v_order.status);
  end if;

  update public.sms_orders
     set status = p_status, error_code = coalesce(p_code, error_code), error_message = coalesce(p_message, error_message),
         finished_at = coalesce(finished_at, now())
   where id = p_order_id;

  if v_order.charged and v_order.refunded_at is null then
    perform 1 from public.users where id = v_order.user_id for update;
    update public.users set balance = balance + v_order.price_usd where id = v_order.user_id returning balance into v_balance;
    insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                             idempotency_key, comment)
    values (v_order.user_id, v_order.price_usd, v_balance, 'sms_refund', 'sms_order', v_order.id,
            'sms-refund:' || v_order.id, 'Возврат за номер: ' || coalesce(p_message, p_status));
    update public.sms_orders set refunded_at = now() where id = p_order_id;
    perform public.hm_sms_log(p_order_id, 'refund', p_status, 'Возвращено покупателю: $' || v_order.price_usd);
    return jsonb_build_object('refunded', true, 'status', p_status, 'balance', v_balance);
  end if;

  if v_order.status is distinct from p_status then
    perform public.hm_sms_log(p_order_id, 'status', p_status, p_message);
  end if;
  return jsonb_build_object('refunded', false, 'status', p_status);
end $$;

-- Applies the supplier's view of an activation (from POST/GET/webhook).
-- Terminal states are final; cancelled / expired go through the refund.
create or replace function public.hm_sms_order_sync(
  p_order_id uuid, p_activation_id text, p_provider_status text, p_phone text,
  p_supplier_cost numeric, p_can_retry boolean, p_expires_at timestamptz, p_cancel_at timestamptz,
  p_verification_type text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.sms_orders;
  v_new text;
  v_raw text := lower(coalesce(p_provider_status, ''));
begin
  select * into v_order from public.sms_orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0001';
  end if;
  if v_order.activation_id is not null and p_activation_id is not null and v_order.activation_id <> p_activation_id then
    raise exception 'activation_mismatch' using errcode = 'P0001';
  end if;

  v_new := case v_raw
    when 'waiting' then 'waiting' when 'ready' then 'waiting'
    when 'received' then 'received' when 'retrying_sms' then 'retrying_sms'
    when 'completed' then 'completed' when 'cancelled' then 'cancelled' when 'canceled' then 'cancelled'
    when 'expired' then 'expired' else null end;

  update public.sms_orders set
    activation_id = coalesce(activation_id, p_activation_id),
    phone_number = coalesce(p_phone, phone_number),
    provider_status = coalesce(nullif(p_provider_status, ''), provider_status),
    supplier_cost_usd = coalesce(p_supplier_cost, supplier_cost_usd),
    can_retry_sms = coalesce(p_can_retry, can_retry_sms),
    expires_at = coalesce(p_expires_at, expires_at),
    cancel_available_at = coalesce(p_cancel_at, cancel_available_at),
    verification_type = coalesce(p_verification_type, verification_type)
  where id = p_order_id;

  if v_order.status in ('completed', 'cancelled', 'expired', 'failed') or v_new is null or v_new = v_order.status then
    return jsonb_build_object('status', v_order.status, 'changed', false);
  end if;

  if v_new in ('cancelled', 'expired') then
    return public.hm_sms_order_refund(p_order_id, v_new, null,
      case v_new when 'cancelled' then 'Активация отменена' else 'Время ожидания SMS истекло' end) || '{"changed": true}'::jsonb;
  end if;

  update public.sms_orders set status = v_new,
         finished_at = case when v_new = 'completed' then now() else finished_at end
   where id = p_order_id;
  perform public.hm_sms_log(p_order_id, 'status', v_new, 'Статус SMS4You: ' || p_provider_status);
  return jsonb_build_object('status', v_new, 'changed', true);
end $$;

-- Stores one received SMS once (by supplier message id).
create or replace function public.hm_sms_add_message(
  p_order_id uuid, p_message_id text, p_code text, p_text text, p_sender text, p_received_at timestamptz, p_source text
) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  insert into public.sms_messages (order_id, provider_message_id, code, text, sender, received_at, source)
  values (p_order_id, p_message_id, p_code, left(p_text, 2000), left(p_sender, 200), p_received_at, p_source)
  on conflict (order_id, provider_message_id) do nothing
  returning id into v_id;
  if v_id is null then
    return false;
  end if;
  update public.sms_orders set status = 'received'
   where id = p_order_id and status in ('creating', 'waiting', 'retrying_sms');
  perform public.hm_sms_log(p_order_id, 'sms', 'received', 'Получено SMS' || coalesce(' от ' || p_sender, ''));
  return true;
end $$;

-- Webhook de-duplication by X-Sms4you-Delivery. Returns 'new' for the first
-- delivery, 'retry' for a repeat of one that was not processed, 'duplicate'
-- for a repeat of one already processed.
create or replace function public.hm_sms_webhook_begin(p_delivery_id text, p_event text, p_payload jsonb)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_row public.sms_webhook_deliveries;
begin
  insert into public.sms_webhook_deliveries (delivery_id, event, payload)
  values (p_delivery_id, p_event, p_payload)
  on conflict (delivery_id) do nothing;
  if found then
    return 'new';
  end if;
  update public.sms_webhook_deliveries set attempts = attempts + 1 where delivery_id = p_delivery_id
  returning * into v_row;
  return case when v_row.status in ('processed', 'ignored') then 'duplicate' else 'retry' end;
end $$;

create or replace function public.hm_sms_webhook_finish(p_delivery_id text, p_status text, p_error text)
returns void language sql security definer set search_path = public as $$
  update public.sms_webhook_deliveries set status = p_status, error = left(p_error, 1000), processed_at = now()
   where delivery_id = p_delivery_id;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_sms_log(uuid,text,text,text)',
    'hm_sms_order_create(uuid,text,text,integer,integer,text,text,numeric,numeric,jsonb)',
    'hm_sms_order_refund(uuid,text,text,text)',
    'hm_sms_order_sync(uuid,text,text,text,numeric,boolean,timestamptz,timestamptz,text)',
    'hm_sms_add_message(uuid,text,text,text,text,timestamptz,text)',
    'hm_sms_webhook_begin(text,text,jsonb)',
    'hm_sms_webhook_finish(text,text,text)'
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
