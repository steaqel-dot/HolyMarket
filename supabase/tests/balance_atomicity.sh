#!/usr/bin/env bash
# Concurrency tests for the balance / order state machine.
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./balance_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.account_order_events, public.balance_transactions, public.account_orders, public.users cascade"
U1=$(q "select id from public.hm_upsert_user(1001,'u1','A',null,'ru',null)")
U2=$(q "select id from public.hm_upsert_user(1002,'u2','B',null,'ru',null)")
q "select public.hm_admin_adjust_balance('$U1', 1000, 'seed', 1, 'seed-1')" >/dev/null
q "select public.hm_admin_adjust_balance('$U1', 1000, 'seed', 1, 'seed-1')" >/dev/null   # duplicate: ignored
q "select public.hm_admin_adjust_balance('$U2', 1000, 'seed', 1, 'seed-2')" >/dev/null
[ "$(q "select balance from users where id='$U1'")" = "1000.00" ] || fail "admin adjust idempotency"

# 1) 20 parallel requests with the SAME idempotency key -> one order, one debit.
for i in $(seq 1 20); do
  q "select public.hm_account_reserve('$U1','idem-same-key',555,'steam',1,'Lot',null,100,120,null,9000,90)" >/dev/null 2>&1 &
done; wait
[ "$(q "select count(*) from account_orders where user_id='$U1'")" = "1" ] || fail "double order for same key"
[ "$(q "select balance from users where id='$U1'")" = "880.00" ] || fail "double debit for same key"
echo "ok  same idempotency key x20 -> 1 order, 1 debit"

# 2) Two users race for the same lot -> exactly one wins.
q "select public.hm_account_reserve('$U2','idem-other-01',555,'steam',1,'Lot',null,100,120,null,9000,90)" >/dev/null 2>&1 \
  && fail "second user reserved a busy lot" || true
[ "$(q "select balance from users where id='$U2'")" = "1000.00" ] || fail "loser was charged"
echo "ok  busy lot rejected, loser not charged"

# 3) Many different lots in parallel cannot overdraw the balance (1000 / 300 = 3).
for i in $(seq 1 10); do
  q "select public.hm_account_reserve('$U2','idem-par-$i',$((700+i)),'steam',1,'Lot',null,250,300,null,9000,90)" >/dev/null 2>&1 &
done; wait
[ "$(q "select count(*) from account_orders where user_id='$U2'")" = "3" ] || fail "overdraw: $(q "select count(*) from account_orders where user_id='$U2'") orders"
[ "$(q "select balance from users where id='$U2'")" = "100.00" ] || fail "wrong balance after parallel buys"
echo "ok  parallel buys stop at zero balance (3 of 10 succeed)"

# 4) Refund is idempotent, including parallel calls.
O=$(q "select id from account_orders where user_id='$U2' order by created_at limit 1")
for i in $(seq 1 10); do q "select public.hm_account_refund('$O','test','parallel')" >/dev/null 2>&1 & done; wait
[ "$(q "select balance from users where id='$U2'")" = "400.00" ] || fail "refund not idempotent: $(q "select balance from users where id='$U2'")"
[ "$(q "select count(*) from balance_transactions where reference_id='$O' and kind='refund'")" = "1" ] || fail "multiple refund rows"
echo "ok  refund x10 in parallel -> credited once"

# 5) Completed order cannot be refunded; refunded order cannot be completed.
O1=$(q "select id from account_orders where user_id='$U1'")
q "select public.hm_account_mark_processing('$O1')" >/dev/null
[ "$(q "select public.hm_account_complete('$O1','enc',null)")" = "t" ] || fail "complete"
[ "$(q "select public.hm_account_refund('$O1','x','y')->>'refunded'")" = "false" ] || fail "refunded a completed order"
[ "$(q "select public.hm_account_complete('$O','enc',null)")" = "f" ] || fail "completed a refunded order"
echo "ok  terminal states are final"

# 6) After a refund the lot becomes purchasable again.
q "select public.hm_account_reserve('$U2','idem-again-01',(select lzt_item_id from account_orders where id='$O'),'steam',1,'Lot',null,250,300,null,9000,90)" >/dev/null \
  || fail "lot not released after refund"
echo "ok  refunded lot can be bought again"

# 7) Leases are exclusive.
O3=$(q "select id from account_orders where idempotency_key='idem-again-01'")
[ -n "$(q "select id from public.hm_account_lease('$O3',30)")" ] || fail "lease 1"
[ -z "$(q "select id from public.hm_account_lease('$O3',30)")" ] || fail "lease taken twice"
echo "ok  lease is exclusive"

# 8) Ledger always matches balances.
[ "$(q "select count(*) from users u where u.balance <> coalesce((select sum(amount) from balance_transactions t where t.user_id=u.id),0)")" = "0" ] \
  || fail "ledger mismatch"
echo "ok  ledger sum == balance for every user"
echo "ALL PASSED"
