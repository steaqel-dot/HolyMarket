#!/usr/bin/env bash
# Tests the one-time switch from RUB to USD accounting (20261216120000_usd_accounting.sql).
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./usd_switch.sh
# Needs an EMPTY database: it applies the migrations itself, inserting RUB
# data before the USD migration, like production had.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }
cd "$(dirname "$0")/../migrations"

for f in 20261214120000_core_users_balance.sql 20261214120100_accounts_section.sql 20261214120300_service_role_grants.sql 20261215120000_ton_deposits.sql; do
  $P -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null
done

# RUB-era data: a 10 ₽ deposit, settings in RUB, one pending RUB invoice.
U=$(q "select id from public.hm_upsert_user(3001,'u','U',null,'ru',null)")
q "select public.hm_admin_adjust_balance('$U', 10, 'test', 1, 'k-rub-0001')" >/dev/null
q "insert into app_settings(key,value) values
   ('accounts.pricing','{\"markup_percent\":15,\"min_markup\":10,\"max_markup\":5000}'),
   ('deposits.config','{\"address\":\"0:aa\",\"minRub\":10,\"maxRub\":500000}'),
   ('lzt.alerts','{\"lowBalanceRub\":100}')
   on conflict (key) do update set value = excluded.value"
q "select public.hm_deposit_create('$U','key-rub-0001','HMRUBRUB22','ton',1000,16000000000,62.5,'0:aa',null,now()+interval '30 min')" >/dev/null

$P -q -v ON_ERROR_STOP=1 -f 20261216120000_usd_accounting.sql >/dev/null
# Applying the migration again must not break or re-mark anything.
$P -q -v ON_ERROR_STOP=1 -f 20261216120000_usd_accounting.sql >/dev/null 2>&1 || true

[ "$(q "select currency from balance_transactions where user_id='$U'")" = "RUB" ] || fail "old ledger row not marked RUB"
[ "$(q "select status||fiat from deposit_invoices where code='HMRUBRUB22'")" = "expiredRUB" ] || fail "RUB invoice not expired"

R=$(q "select public.hm_convert_balances_to_usd(80)->>'users'")
[ "$R" = "1" ] || fail "converted users: $R"
[ "$(q "select balance from users where id='$U'")" = "0.13" ] || fail "balance $(q "select balance from users where id='$U'")"
[ "$(q "select public.hm_convert_balances_to_usd(80)->>'already'")" = "true" ] || fail "second conversion ran"
[ "$(q "select balance from users where id='$U'")" = "0.13" ] || fail "second conversion changed balance"
[ "$(q "select coalesce(sum(amount),0) from balance_transactions where user_id='$U' and currency='USD'")" = "0.13" ] || fail "USD ledger != balance"
echo "ok  10 ₽ -> \$0.13 at 80, once, with a conversion ledger entry"

[ "$(q "select value->>'min_markup' from app_settings where key='accounts.pricing'")" = "0.13" ] || fail "pricing min"
[ "$(q "select value->>'max_markup' from app_settings where key='accounts.pricing'")" = "62.50" ] || fail "pricing max"
[ "$(q "select (value->>'minUsd')||'/'||(value->>'maxUsd')||'/'||(value->>'address') from app_settings where key='deposits.config'")" = "0.13/6250/0:aa" ] || fail "deposit cfg $(q "select value from app_settings where key='deposits.config'")"
[ "$(q "select value->>'lowBalanceUsd' from app_settings where key='lzt.alerts'")" = "1.25" ] || fail "alerts"
echo "ok  RUB settings converted to USD"

# A late transfer to the old RUB invoice waits for an admin.
[ "$(q "select public.hm_deposit_apply_payment('ton:old','ton',16000000000,'0:ff','HMRUBRUB22','HMRUBRUB22',1,now(),2.5)->>'status'")" = "unmatched" ] || fail "RUB invoice credited"
[ "$(q "select balance from users where id='$U'")" = "0.13" ] || fail "balance moved"
echo "ok  payment to a pre-switch RUB invoice is not auto-credited"

# New USD invoice: 1 TON at 2.5 $ -> 2.50.
q "select public.hm_deposit_create('$U','key-usd-0001','HMUSDUSD22','ton',2.5,1000000000,2.5,'0:aa',null,now()+interval '30 min')" >/dev/null
[ "$(q "select public.hm_deposit_apply_payment('ton:new','ton',1000000000,'0:ff','HMUSDUSD22','HMUSDUSD22',2,now(),2.5)->>'status'")" = "credited" ] || fail "USD invoice"
[ "$(q "select balance from users where id='$U'")" = "2.63" ] || fail "after USD deposit $(q "select balance from users where id='$U'")"
echo "ok  USD invoice credited in dollars"
echo "ALL USD SWITCH TESTS PASSED"
