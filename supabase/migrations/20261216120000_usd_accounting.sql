-- HolyMarket switches its accounting from RUB to USD.
--
-- * users.balance, balance_transactions, account_orders.cost/price/profit,
--   deposit invoices and payments are in USD from now on.
-- * The LZT.Market account stays in RUB: LZT returns lot prices in RUB only
--   (rub_price; there is no USD price field) and fast-buy is paid in the
--   account currency. Every order therefore also keeps what LZT charged in RUB
--   (lzt_cost) and the RUB-per-USD rate it was priced at (fx_rate).
-- * Nothing is deleted. Rows written before the switch are marked with
--   currency/fiat = 'RUB'; balances are converted once, each with a
--   'conversion' ledger entry, by hm_convert_balances_to_usd(rate).

-- ------------------------------------------------------------ ledger
alter table public.balance_transactions add column if not exists currency text not null default 'USD';
update public.balance_transactions set currency = 'RUB'
 where created_at < now() and currency = 'USD'
   and not exists (select 1 from public.app_settings where key = 'accounting.currency');
alter table public.balance_transactions drop constraint if exists balance_tx_kind;
alter table public.balance_transactions add constraint balance_tx_kind
  check (kind in ('deposit', 'admin_adjust', 'purchase', 'refund', 'conversion'));
alter table public.balance_transactions drop constraint if exists balance_tx_currency;
alter table public.balance_transactions add constraint balance_tx_currency check (currency in ('USD', 'RUB'));
comment on column public.users.balance is 'Internal balance in USD';
-- The TON coin is called Gram in the app; only the label of past entries changes.
update public.balance_transactions set comment = replace(comment, 'Пополнение TON', 'Пополнение Gram')
 where comment like 'Пополнение TON%';

-- ------------------------------------------------------------ orders
alter table public.account_orders add column if not exists lzt_cost numeric(14,2);
alter table public.account_orders add column if not exists fx_rate numeric(20,6);
update public.account_orders set lzt_cost = cost_amount where lzt_cost is null;  -- pre-switch orders were RUB
comment on column public.account_orders.cost_amount is 'LZT cost converted to USD';
comment on column public.account_orders.price_amount is 'Price paid by the buyer, USD';
comment on column public.account_orders.lzt_cost is 'What fast-buy pays from the RUB LZT account, RUB';
comment on column public.account_orders.fx_rate is 'RUB per 1 USD used to price the order';

-- --------------------------------------------------------- deposits
alter table public.deposit_invoices rename column amount_rub to amount_usd;
alter table public.deposit_invoices rename column rate_rub to rate_usd;
alter table public.deposit_invoices rename column credited_rub to credited_usd;
alter table public.deposit_invoices add column if not exists fiat text not null default 'USD';
alter table public.chain_payments rename column credited_rub to credited_usd;
alter table public.chain_payments add column if not exists fiat text not null default 'USD';
update public.deposit_invoices set fiat = 'RUB'
 where not exists (select 1 from public.app_settings where key = 'accounting.currency');
update public.chain_payments set fiat = 'RUB'
 where credited_usd is not null and not exists (select 1 from public.app_settings where key = 'accounting.currency');
-- Unpaid RUB invoices can no longer be paid automatically.
update public.deposit_invoices set status = 'expired' where status = 'pending' and fiat = 'RUB';
alter table public.deposit_invoices drop constraint if exists deposit_invoices_amounts;
alter table public.deposit_invoices add constraint deposit_invoices_amounts
  check (amount_usd > 0 and amount_units > 0 and rate_usd > 0);

-- ------------------------------------------------ reserve (new shape)
drop function if exists public.hm_account_reserve(uuid, text, bigint, text, integer, text, jsonb, numeric, numeric, jsonb);

create or replace function public.hm_account_reserve(
  p_user_id uuid,
  p_idempotency_key text,
  p_lzt_item_id bigint,
  p_category text,
  p_category_id integer,
  p_title text,
  p_snapshot jsonb,
  p_cost numeric,          -- USD
  p_price numeric,         -- USD
  p_pricing_rule jsonb,
  p_lzt_cost numeric,      -- RUB, paid to LZT
  p_fx_rate numeric        -- RUB per USD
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
  if p_cost is null or p_cost <= 0 or p_price is null or p_price < p_cost
     or p_lzt_cost is null or p_lzt_cost <= 0 or p_fx_rate is null or p_fx_rate <= 0 then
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
                                       item_snapshot, cost_amount, price_amount, pricing_rule, status,
                                       lzt_cost, fx_rate)
    values (p_user_id, p_idempotency_key, p_lzt_item_id, p_category, p_category_id, p_title,
            coalesce(p_snapshot, '{}'), p_cost, p_price, coalesce(p_pricing_rule, '{}'), 'reserved',
            p_lzt_cost, p_fx_rate)
    returning * into v_order;
  exception when unique_violation then
    raise exception 'item_busy' using errcode = 'P0001';
  end;

  update public.users set balance = balance - p_price where id = p_user_id
    returning balance into v_balance;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id, comment)
  values (p_user_id, -p_price, v_balance, 'purchase', 'account_order', v_order.id,
          'Покупка аккаунта #' || p_lzt_item_id);

  perform public.hm_account_log(v_order.id, 'reserved', 'Средства зарезервированы: $' || p_price);

  return jsonb_build_object('order_id', v_order.id, 'status', v_order.status, 'created', true,
                            'lzt_item_id', v_order.lzt_item_id, 'balance', v_balance);
end $$;

-- ------------------------------------------------ deposits (USD names)
drop function if exists public.hm_deposit_create(uuid, text, text, text, numeric, numeric, numeric, text, text, timestamptz);
create or replace function public.hm_deposit_create(
  p_user_id uuid, p_idempotency_key text, p_code text, p_asset text,
  p_amount_usd numeric, p_amount_units numeric, p_rate_usd numeric,
  p_pay_to_raw text, p_from_address_raw text, p_expires_at timestamptz
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_inv public.deposit_invoices;
  v_blocked boolean;
begin
  if p_idempotency_key is null or length(p_idempotency_key) < 8 then
    raise exception 'invalid_idempotency_key' using errcode = 'P0001';
  end if;
  select * into v_inv from public.deposit_invoices where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('invoice_id', v_inv.id, 'created', false);
  end if;
  select is_blocked into v_blocked from public.users where id = p_user_id;
  if not found then raise exception 'user_not_found' using errcode = 'P0001'; end if;
  if v_blocked then raise exception 'user_blocked' using errcode = 'P0001'; end if;
  if (select count(*) from public.deposit_invoices
      where user_id = p_user_id and status = 'pending' and expires_at > now()) >= 5 then
    raise exception 'too_many_invoices' using errcode = 'P0001';
  end if;

  insert into public.deposit_invoices (user_id, idempotency_key, code, asset, amount_usd, amount_units, rate_usd,
                                       pay_to_raw, from_address_raw, expires_at, fiat)
  values (p_user_id, p_idempotency_key, p_code, p_asset, p_amount_usd, p_amount_units, p_rate_usd,
          p_pay_to_raw, p_from_address_raw, p_expires_at, 'USD')
  returning * into v_inv;
  return jsonb_build_object('invoice_id', v_inv.id, 'created', true);
end $$;

-- Same logic as before, in USD. A transfer against a pre-switch RUB invoice
-- is not credited automatically: it waits for an admin.
create or replace function public.hm_deposit_apply_payment(
  p_tx_key text, p_asset text, p_amount_units numeric, p_from_raw text,
  p_comment text, p_code text, p_lt numeric, p_occurred_at timestamptz,
  p_current_rate numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_payment_id bigint;
  v_existing public.chain_payments;
  v_inv public.deposit_invoices;
  v_unit numeric;
  v_rate numeric;
  v_usd numeric(14,2);
  v_balance numeric(14,2);
  v_tx_id bigint;
  v_late boolean;
begin
  if p_amount_units is null or p_amount_units <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;

  insert into public.chain_payments (tx_key, asset, amount_units, from_address_raw, comment, code, lt, occurred_at, status)
  values (p_tx_key, p_asset, p_amount_units, p_from_raw, left(p_comment, 500), p_code, p_lt, p_occurred_at, 'unmatched')
  on conflict (tx_key) do nothing
  returning id into v_payment_id;

  if v_payment_id is null then
    select * into v_existing from public.chain_payments where tx_key = p_tx_key;
    return jsonb_build_object('status', v_existing.status, 'duplicate', true);
  end if;

  if p_code is null then
    update public.chain_payments set note = 'Нет кода счёта в комментарии' where id = v_payment_id;
    return jsonb_build_object('status', 'unmatched', 'duplicate', false);
  end if;

  select * into v_inv from public.deposit_invoices where code = p_code for update;
  if not found then
    update public.chain_payments set note = 'Счёт с таким кодом не найден' where id = v_payment_id;
    return jsonb_build_object('status', 'unmatched', 'duplicate', false);
  end if;
  if v_inv.fiat <> 'USD' then
    update public.chain_payments set note = 'Счёт выставлен в рублях до перехода на $', invoice_id = v_inv.id,
      user_id = v_inv.user_id where id = v_payment_id;
    return jsonb_build_object('status', 'unmatched', 'duplicate', false);
  end if;
  if v_inv.asset <> p_asset then
    update public.chain_payments set note = 'Монета не совпадает со счётом', invoice_id = v_inv.id, user_id = v_inv.user_id
      where id = v_payment_id;
    return jsonb_build_object('status', 'unmatched', 'duplicate', false);
  end if;

  v_unit := case p_asset when 'ton' then 1e9 else 1e6 end;
  v_late := v_inv.status <> 'pending' or coalesce(p_occurred_at, now()) > v_inv.expires_at;
  v_rate := v_inv.rate_usd;
  if v_late then
    if p_current_rate is null or p_current_rate <= 0 then
      update public.chain_payments set note = 'Оплата после срока счёта, нет текущего курса',
        invoice_id = v_inv.id, user_id = v_inv.user_id where id = v_payment_id;
      return jsonb_build_object('status', 'unmatched', 'duplicate', false);
    end if;
    v_rate := least(v_rate, p_current_rate);
  end if;

  v_usd := floor(p_amount_units / v_unit * v_rate * 100) / 100;
  if v_usd < 0.01 then
    update public.chain_payments set status = 'ignored', note = 'Сумма меньше 1 цента',
      invoice_id = v_inv.id, user_id = v_inv.user_id where id = v_payment_id;
    return jsonb_build_object('status', 'ignored', 'duplicate', false);
  end if;

  update public.users set balance = balance + v_usd where id = v_inv.user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (v_inv.user_id, v_usd, v_balance, 'deposit', 'deposit_invoice', v_inv.id, 'chain:' || p_tx_key,
          'Пополнение ' || case p_asset when 'ton' then 'Gram' else 'USD₮' end
            || case when v_late then ' (по курсу на момент зачисления)' else '' end)
  returning id into v_tx_id;

  update public.chain_payments
     set status = 'credited', invoice_id = v_inv.id, user_id = v_inv.user_id, credited_usd = v_usd, fiat = 'USD',
         balance_tx_id = v_tx_id, resolved_at = now(),
         note = case when v_late then 'Зачислено после срока счёта' else null end
   where id = v_payment_id;
  update public.deposit_invoices
     set status = 'paid', paid_at = coalesce(paid_at, now()),
         paid_units = paid_units + p_amount_units, credited_usd = credited_usd + v_usd
   where id = v_inv.id;

  return jsonb_build_object('status', 'credited', 'duplicate', false, 'credited_usd', v_usd,
                            'user_id', v_inv.user_id, 'invoice_id', v_inv.id);
end $$;

drop function if exists public.hm_deposit_manual_credit(bigint, uuid, numeric, bigint, text);
create or replace function public.hm_deposit_manual_credit(
  p_payment_id bigint, p_user_id uuid, p_amount_usd numeric, p_admin_telegram_id bigint, p_comment text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_p public.chain_payments;
  v_balance numeric(14,2);
  v_tx_id bigint;
begin
  if p_amount_usd is null or p_amount_usd <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  select * into v_p from public.chain_payments where id = p_payment_id for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  if v_p.status <> 'unmatched' then raise exception 'payment_already_resolved' using errcode = 'P0001'; end if;

  update public.users set balance = balance + round(p_amount_usd, 2) where id = p_user_id returning balance into v_balance;
  if not found then raise exception 'user_not_found' using errcode = 'P0001'; end if;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, idempotency_key,
                                           comment, created_by)
  values (p_user_id, round(p_amount_usd, 2), v_balance, 'deposit', 'chain_payment', 'chain:' || v_p.tx_key,
          coalesce(nullif(p_comment, ''), 'Пополнение ' || case v_p.asset when 'ton' then 'Gram' else 'USD₮' end
            || ' (зачислено вручную)'), p_admin_telegram_id)
  returning id into v_tx_id;

  update public.chain_payments
     set status = 'manual_credited', user_id = p_user_id, credited_usd = round(p_amount_usd, 2), fiat = 'USD',
         balance_tx_id = v_tx_id, resolved_by = p_admin_telegram_id, resolved_at = now()
   where id = p_payment_id;
  return jsonb_build_object('balance', v_balance, 'credited_usd', round(p_amount_usd, 2));
end $$;

-- ------------------------------------------- one-time balance switch
-- Converts every RUB balance to USD at p_rub_per_usd and records it in the
-- ledger. Runs once: a second call returns {already: true} and changes nothing.
create or replace function public.hm_convert_balances_to_usd(p_rub_per_usd numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user record;
  v_usd numeric(14,2);
  v_n integer := 0;
begin
  if p_rub_per_usd is null or p_rub_per_usd < 20 or p_rub_per_usd > 1000 then
    raise exception 'invalid_rate' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('hm_convert_balances_to_usd'));
  if exists (select 1 from public.app_settings where key = 'accounting.currency') then
    return jsonb_build_object('already', true);
  end if;

  for v_user in select id, balance from public.users where balance <> 0 for update loop
    -- Never round a positive balance down to nothing.
    v_usd := greatest(round(v_user.balance / p_rub_per_usd, 2), 0.01);
    update public.users set balance = v_usd where id = v_user.id;
    insert into public.balance_transactions (user_id, amount, balance_after, kind, currency, idempotency_key, comment)
    values (v_user.id, v_usd, v_usd, 'conversion', 'USD', 'usd-switch:' || v_user.id,
            'Перевод баланса в доллары: ' || v_user.balance || ' ₽ → $' || v_usd
              || ' по курсу ' || round(p_rub_per_usd, 4) || ' ₽ за $1');
    v_n := v_n + 1;
  end loop;

  insert into public.app_settings (key, value)
  values ('accounting.currency', jsonb_build_object('currency', 'USD', 'rubPerUsd', p_rub_per_usd, 'at', now()));

  -- Settings that were in RUB.
  update public.app_settings set value = jsonb_build_object(
      'markup_percent', coalesce((value->>'markup_percent')::numeric, 15),
      'min_markup', round(coalesce((value->>'min_markup')::numeric, 10) / p_rub_per_usd, 2),
      'max_markup', round(coalesce((value->>'max_markup')::numeric, 5000) / p_rub_per_usd, 2)),
    updated_at = now()
   where key = 'accounts.pricing';
  update public.app_settings set value = (value - 'minRub' - 'maxRub') || jsonb_build_object(
      'minUsd', greatest(round(coalesce((value->>'minRub')::numeric, 100) / p_rub_per_usd, 2), 0.1),
      'maxUsd', round(coalesce((value->>'maxRub')::numeric, 500000) / p_rub_per_usd, 0)),
    updated_at = now()
   where key = 'deposits.config';
  update public.app_settings set value = jsonb_build_object(
      'lowBalanceUsd', round(coalesce((value->>'lowBalanceRub')::numeric, 1000) / p_rub_per_usd, 2)),
    updated_at = now()
   where key = 'lzt.alerts';

  return jsonb_build_object('already', false, 'users', v_n);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_account_reserve(uuid,text,bigint,text,integer,text,jsonb,numeric,numeric,jsonb,numeric,numeric)',
    'hm_deposit_create(uuid,text,text,text,numeric,numeric,numeric,text,text,timestamptz)',
    'hm_deposit_apply_payment(text,text,numeric,text,text,text,numeric,timestamptz,numeric)',
    'hm_deposit_manual_credit(bigint,uuid,numeric,bigint,text)',
    'hm_convert_balances_to_usd(numeric)'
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
