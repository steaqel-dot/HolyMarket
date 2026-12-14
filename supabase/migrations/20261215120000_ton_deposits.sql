-- Balance top-ups in TON / USDT (TON network), paid straight to the shop's
-- own wallet. The server never holds a private key: it only watches incoming
-- transfers to the shop address (read-only blockchain API) and credits the
-- buyer's internal RUB balance.
--
-- Matching: every invoice has a unique code (e.g. HM7K2QX9PA) that the buyer's
-- wallet puts into the transfer comment. One blockchain transfer can be
-- credited at most once: chain_payments.tx_key is unique, and the ledger entry
-- uses idempotency_key 'chain:<tx_key>'.

-- ------------------------------------------------------------ wallets
create table if not exists public.ton_wallets (
  user_id          uuid primary key references public.users(id) on delete cascade,
  address_raw      text not null unique,       -- 0:<64 hex>, proven with ton_proof
  address_friendly text not null,
  verified_at      timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
comment on table public.ton_wallets is 'TON wallet linked by a user through TON Connect (ownership proven with ton_proof).';

-- ----------------------------------------------------------- invoices
create table if not exists public.deposit_invoices (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users(id) on delete restrict,
  code             text not null unique,
  asset            text not null,
  amount_rub       numeric(14,2) not null,
  amount_units     numeric(39,0) not null,     -- nanoTON (1e-9) or USDT units (1e-6)
  rate_rub         numeric(20,6) not null,     -- RUB per 1 coin at creation
  pay_to_raw       text not null,              -- shop address at creation
  from_address_raw text,                       -- linked wallet, if any (informational)
  status           text not null default 'pending',
  expires_at       timestamptz not null,
  paid_at          timestamptz,
  paid_units       numeric(39,0) not null default 0,
  credited_rub     numeric(14,2) not null default 0,
  idempotency_key  text not null,
  created_at       timestamptz not null default now(),
  constraint deposit_invoices_asset check (asset in ('ton', 'usdt')),
  constraint deposit_invoices_status check (status in ('pending', 'paid', 'expired')),
  constraint deposit_invoices_amounts check (amount_rub > 0 and amount_units > 0 and rate_rub > 0),
  constraint deposit_invoices_idem unique (user_id, idempotency_key)
);
create index if not exists deposit_invoices_user_idx on public.deposit_invoices (user_id, created_at desc);
create index if not exists deposit_invoices_pending_idx on public.deposit_invoices (expires_at) where status = 'pending';

-- --------------------------------------------- incoming transfers seen
create table if not exists public.chain_payments (
  id               bigint generated always as identity primary key,
  tx_key           text not null unique,       -- '<asset>:<transaction hash>'
  asset            text not null,
  amount_units     numeric(39,0) not null,
  from_address_raw text,
  comment          text,
  code             text,
  lt               numeric(30,0),
  occurred_at      timestamptz,
  status           text not null,
  note             text,
  invoice_id       uuid references public.deposit_invoices(id),
  user_id          uuid references public.users(id),
  credited_rub     numeric(14,2),
  balance_tx_id    bigint references public.balance_transactions(id),
  resolved_by      bigint,
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  constraint chain_payments_asset check (asset in ('ton', 'usdt')),
  constraint chain_payments_status check (status in ('credited', 'unmatched', 'manual_credited', 'ignored'))
);
create index if not exists chain_payments_status_idx on public.chain_payments (status, created_at desc);
create index if not exists chain_payments_invoice_idx on public.chain_payments (invoice_id);

alter table public.ton_wallets enable row level security;
alter table public.deposit_invoices enable row level security;
alter table public.chain_payments enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.ton_wallets, public.deposit_invoices, public.chain_payments to service_role;
    grant usage, select on all sequences in schema public to service_role;
  end if;
end $$;

-- ---------------------------------------------------- create invoice
-- Idempotent per (user, key): a repeated request returns the same invoice.
create or replace function public.hm_deposit_create(
  p_user_id uuid, p_idempotency_key text, p_code text, p_asset text,
  p_amount_rub numeric, p_amount_units numeric, p_rate_rub numeric,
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

  insert into public.deposit_invoices (user_id, idempotency_key, code, asset, amount_rub, amount_units, rate_rub,
                                       pay_to_raw, from_address_raw, expires_at)
  values (p_user_id, p_idempotency_key, p_code, p_asset, p_amount_rub, p_amount_units, p_rate_rub,
          p_pay_to_raw, p_from_address_raw, p_expires_at)
  returning * into v_inv;
  return jsonb_build_object('invoice_id', v_inv.id, 'created', true);
end $$;

-- ------------------------------------------- apply a seen transfer
-- Called by the scanner for every incoming transfer to the shop wallet.
-- Everything happens in one transaction; a transfer is recorded once and
-- credited at most once.
--
-- Amount credited: paid_units at the invoice's locked rate. If the invoice is
-- already expired or already paid, the lower of the locked and the current
-- rate is used (p_current_rate; without it the payment waits for an admin).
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
  v_rub numeric(14,2);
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
  if v_inv.asset <> p_asset then
    update public.chain_payments set note = 'Монета не совпадает со счётом', invoice_id = v_inv.id, user_id = v_inv.user_id
      where id = v_payment_id;
    return jsonb_build_object('status', 'unmatched', 'duplicate', false);
  end if;

  v_unit := case p_asset when 'ton' then 1e9 else 1e6 end;
  v_late := v_inv.status <> 'pending' or coalesce(p_occurred_at, now()) > v_inv.expires_at;
  v_rate := v_inv.rate_rub;
  if v_late then
    if p_current_rate is null or p_current_rate <= 0 then
      update public.chain_payments set note = 'Оплата после срока счёта, нет текущего курса',
        invoice_id = v_inv.id, user_id = v_inv.user_id where id = v_payment_id;
      return jsonb_build_object('status', 'unmatched', 'duplicate', false);
    end if;
    v_rate := least(v_rate, p_current_rate);
  end if;

  v_rub := floor(p_amount_units / v_unit * v_rate * 100) / 100;
  if v_rub < 0.01 then
    update public.chain_payments set status = 'ignored', note = 'Сумма меньше 1 копейки',
      invoice_id = v_inv.id, user_id = v_inv.user_id where id = v_payment_id;
    return jsonb_build_object('status', 'ignored', 'duplicate', false);
  end if;

  update public.users set balance = balance + v_rub where id = v_inv.user_id returning balance into v_balance;
  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, reference_id,
                                           idempotency_key, comment)
  values (v_inv.user_id, v_rub, v_balance, 'deposit', 'deposit_invoice', v_inv.id, 'chain:' || p_tx_key,
          'Пополнение ' || upper(p_asset) || case when v_late then ' (по курсу на момент зачисления)' else '' end)
  returning id into v_tx_id;

  update public.chain_payments
     set status = 'credited', invoice_id = v_inv.id, user_id = v_inv.user_id, credited_rub = v_rub,
         balance_tx_id = v_tx_id, resolved_at = now(),
         note = case when v_late then 'Зачислено после срока счёта' else null end
   where id = v_payment_id;
  update public.deposit_invoices
     set status = 'paid', paid_at = coalesce(paid_at, now()),
         paid_units = paid_units + p_amount_units, credited_rub = credited_rub + v_rub
   where id = v_inv.id;

  return jsonb_build_object('status', 'credited', 'duplicate', false, 'credited_rub', v_rub,
                            'user_id', v_inv.user_id, 'invoice_id', v_inv.id);
end $$;

-- ------------------------------------- admin: credit an unmatched one
create or replace function public.hm_deposit_manual_credit(
  p_payment_id bigint, p_user_id uuid, p_amount_rub numeric, p_admin_telegram_id bigint, p_comment text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_p public.chain_payments;
  v_balance numeric(14,2);
  v_tx_id bigint;
begin
  if p_amount_rub is null or p_amount_rub <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  select * into v_p from public.chain_payments where id = p_payment_id for update;
  if not found then raise exception 'payment_not_found' using errcode = 'P0001'; end if;
  if v_p.status <> 'unmatched' then raise exception 'payment_already_resolved' using errcode = 'P0001'; end if;

  update public.users set balance = balance + round(p_amount_rub, 2) where id = p_user_id returning balance into v_balance;
  if not found then raise exception 'user_not_found' using errcode = 'P0001'; end if;

  insert into public.balance_transactions (user_id, amount, balance_after, kind, reference_type, idempotency_key,
                                           comment, created_by)
  values (p_user_id, round(p_amount_rub, 2), v_balance, 'deposit', 'chain_payment', 'chain:' || v_p.tx_key,
          coalesce(nullif(p_comment, ''), 'Пополнение ' || upper(v_p.asset) || ' (зачислено вручную)'), p_admin_telegram_id)
  returning id into v_tx_id;

  update public.chain_payments
     set status = 'manual_credited', user_id = p_user_id, credited_rub = round(p_amount_rub, 2),
         balance_tx_id = v_tx_id, resolved_by = p_admin_telegram_id, resolved_at = now()
   where id = p_payment_id;
  return jsonb_build_object('balance', v_balance, 'credited_rub', round(p_amount_rub, 2));
end $$;

create or replace function public.hm_deposit_ignore(p_payment_id bigint, p_admin_telegram_id bigint, p_note text)
returns boolean
language sql security definer set search_path = public as $$
  update public.chain_payments
     set status = 'ignored', note = coalesce(nullif(p_note, ''), note), resolved_by = p_admin_telegram_id, resolved_at = now()
   where id = p_payment_id and status = 'unmatched'
  returning true;
$$;

create or replace function public.hm_deposit_expire()
returns integer
language sql security definer set search_path = public as $$
  with e as (
    update public.deposit_invoices set status = 'expired'
     where status = 'pending' and expires_at < now() returning 1
  ) select count(*)::integer from e;
$$;

-- Total RUB owed to buyers (sum of internal balances), for the admin overview.
create or replace function public.hm_total_user_balance()
returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(balance), 0) from public.users;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'hm_total_user_balance()',
    'hm_deposit_create(uuid,text,text,text,numeric,numeric,numeric,text,text,timestamptz)',
    'hm_deposit_apply_payment(text,text,numeric,text,text,text,numeric,timestamptz,numeric)',
    'hm_deposit_manual_credit(bigint,uuid,numeric,bigint,text)',
    'hm_deposit_ignore(bigint,bigint,text)',
    'hm_deposit_expire()'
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
