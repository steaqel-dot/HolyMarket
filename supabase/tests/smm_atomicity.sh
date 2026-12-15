#!/usr/bin/env bash
# Tests for «Накрутка» orders (hm_smm_* functions): one order and one debit
# per request, `add` claimed once, refunds once and never above the price, no
# completion after a refund, ledger = balance.
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./smm_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.smm_order_events, public.smm_orders, public.balance_transactions cascade"
U=$(q "select id from public.hm_upsert_user(5001,'s1','S',null,'ru',null)")
V=$(q "select id from public.hm_upsert_user(5002,'s2','S',null,'ru',null)")
q "update users set balance = 20 where id in ('$U','$V')"
bal() { q "select balance from users where id='$1'"; }
create() { # user key price
  q "select public.hm_smm_order_create('$1','$2',101,'Telegram members','telegram','https://t.me/chan',1000,1.5,1.5,$3,'{}')->>'order_id'"
}

# 1) Same key x20 in parallel -> one order, one debit.
for i in $(seq 1 20); do create "$U" key-smm-0001 2.00 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from smm_orders")" = "1" ] || fail "duplicate orders"
[ "$(bal "$U")" = "18.00" ] || fail "double debit: $(bal "$U")"
[ "$(q "select count(*) from balance_transactions where kind='smm_purchase'")" = "1" ] || fail "ledger rows"
O=$(q "select id from smm_orders")
echo "ok  same request x20 in parallel -> one order, debited once"

# 2) Insufficient funds -> refused, nothing written.
if create "$V" key-poor-0001 500 >/dev/null 2>&1; then fail "order beyond balance"; fi
[ "$(q "select count(*) from smm_orders where user_id='$V'")" = "0" ] || fail "row written"
echo "ok  insufficient funds refused"

# 3) Parallel spending past zero: 20 orders of 1.50 from a balance of 20 -> 13 at most.
for i in $(seq 1 20); do create "$V" "key-par-$i-0000" 1.50 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from smm_orders where user_id='$V'")" = "13" ] || fail "parallel orders: $(q "select count(*) from smm_orders where user_id='$V'")"
[ "$(bal "$V")" = "0.50" ] || fail "balance after parallel orders: $(bal "$V")"
echo "ok  parallel orders never overdraw"

# 4) The right to send is taken once.
R=$(for i in $(seq 1 20); do q "select public.hm_smm_order_claim('$O')" & done; wait)
[ "$(echo "$R" | grep -c '^t$')" = "1" ] || fail "claimed $(echo "$R" | grep -c '^t$') times"
[ "$(q "select status||attempts from smm_orders where id='$O'")" = "sending1" ] || fail "state after claim"
echo "ok  add is claimed exactly once"

# 5) Refund guarded by the status the caller saw.
[ "$(q "select public.hm_smm_order_refund('$O',null,'refunded','x','y',array['reserved'])->>'refunded'")" = "false" ] || fail "refund from wrong state"
[ "$(bal "$U")" = "18.00" ] || fail "money moved"
echo "ok  refund skipped when the order moved on"

# 6) Placed, then partial refund x10 in parallel -> once, capped by the price.
q "select public.hm_smm_order_placed('$O',777001,null)" >/dev/null
if q "select public.hm_smm_order_placed('$O',777002,null)" >/dev/null 2>&1; then fail "re-placed with another id"; fi
for i in $(seq 1 10); do q "select public.hm_smm_order_refund('$O',0.734,'partial','partial','m',array['placed'])" >/dev/null & done; wait
[ "$(bal "$U")" = "18.73" ] || fail "partial refund: $(bal "$U")"
[ "$(q "select status||':'||refunded_usd from smm_orders where id='$O'")" = "partial:0.73" ] || fail "partial state"
[ "$(q "select count(*) from balance_transactions where kind='smm_refund'")" = "1" ] || fail "refund rows"
echo "ok  partial refund applied once, rounded down"

# 7) No completion after a refund; no refund after completion.
if q "select public.hm_smm_order_complete('$O',null)" >/dev/null 2>&1; then fail "completed after refund"; fi
O2=$(create "$U" key-smm-0002 1.00)
q "select public.hm_smm_order_claim('$O2')" >/dev/null
q "select public.hm_smm_order_placed('$O2',777003,null)" >/dev/null
q "select public.hm_smm_order_complete('$O2',null)" >/dev/null
[ "$(q "select public.hm_smm_order_complete('$O2',null)->>'changed'")" = "false" ] || fail "complete not idempotent"
[ "$(q "select public.hm_smm_order_refund('$O2',null,'canceled','x','y',null)->>'refunded'")" = "false" ] || fail "refund after completion"
echo "ok  completed never refunded, refunded never completed"

# 8) Refund above the price is capped.
O3=$(create "$U" key-smm-0003 1.00)
B=$(bal "$U")
q "select public.hm_smm_order_refund('$O3',999,'refunded','x','y',null)" >/dev/null
[ "$(q "select round(balance - $B, 2) from users where id='$U'")" = "1.00" ] || fail "refund above price"
echo "ok  refund never exceeds the price"

# 9) Review -> link to the supplier order; one supplier order id per order.
O4=$(create "$U" key-smm-0004 1.00)
q "select public.hm_smm_order_claim('$O4')" >/dev/null
[ "$(q "select public.hm_smm_order_review('$O4','timeout','t')")" = "t" ] || fail "review"
if q "select public.hm_smm_order_placed('$O4',777003,null)" >/dev/null 2>&1; then fail "two orders share one supplier id"; fi
q "select public.hm_smm_order_placed('$O4',777004,null)" >/dev/null
[ "$(q "select status from smm_orders where id='$O4'")" = "placed" ] || fail "link from review"
echo "ok  review links to a supplier order once"

# 10) Ledger matches balances.
for u in "$U" "$V"; do
  [ "$(q "select 20 + coalesce(sum(amount),0) = (select balance from users where id='$u') from balance_transactions where user_id='$u'")" = "t" ] || fail "ledger != balance for $u"
done
echo "ok  ledger = balance"
echo "ALL SMM ATOMICITY TESTS PASSED"
