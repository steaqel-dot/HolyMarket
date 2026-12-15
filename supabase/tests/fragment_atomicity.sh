#!/usr/bin/env bash
# Tests for Telegram Stars / Premium orders (hm_frag_* functions): one order and
# one debit per request, no overdraft under concurrent orders, one worker per
# order, refund exactly once, never deliver on top of a refund and vice versa.
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./fragment_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.fragment_order_events, public.fragment_orders, public.balance_transactions cascade"
U=$(q "select id from public.hm_upsert_user(5001,'f1','F',null,'ru',null)")
q "update users set balance = 10 where id = '$U'"
bal() { q "select balance from users where id='$U'"; }
create() { # key price
  q "select public.hm_frag_order_create('$U','$1','stars','friend_one',100,$2,1.5,500,'{}')->>'order_id'"
}

# 1) Same key x20 in parallel -> one order, one debit.
for i in $(seq 1 20); do create key-frag-0001 1.73 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from fragment_orders")" = "1" ] || fail "duplicate orders"
[ "$(bal)" = "8.27" ] || fail "double debit: $(bal)"
O=$(q "select id from fragment_orders")
echo "ok  same request x20 in parallel -> one order, debited once"

# 2) 20 different orders of \$1 against \$8.27 -> at most 8 succeed, never negative.
for i in $(seq 1 20); do create "key-many-$i-0000" 1 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from fragment_orders where price_usd = 1")" = "8" ] || fail "orders beyond balance: $(q "select count(*) from fragment_orders where price_usd = 1")"
[ "$(bal)" = "0.27" ] || fail "balance $(bal)"
echo "ok  concurrent orders never overdraw the balance"

# 3) One worker per order.
W=$(for i in $(seq 1 10); do q "select public.hm_frag_order_claim('$O', array['reserved'], 60)" & done; wait)
[ "$(echo "$W" | grep -c '^t$')" = "1" ] || fail "claimed by $(echo "$W" | grep -c '^t$') workers"
echo "ok  claimed by exactly one worker"

# 4) Refund guarded by the status the caller saw; parallel refunds -> once.
[ "$(q "select public.hm_frag_order_refund('$O','x','y',array['reserved'])->>'refunded'")" = "false" ] || fail "refunded an order that moved on"
for i in $(seq 1 10); do q "select public.hm_frag_order_refund('$O','fragment','x',array['processing'])" >/dev/null 2>&1 & done; wait
[ "$(bal)" = "2.00" ] || fail "refund amount $(bal)"
[ "$(q "select count(*) from balance_transactions where kind='fragment_refund'")" = "1" ] || fail "refund rows"
echo "ok  refunded exactly once"

# 5) Never deliver on top of a refund.
if q "select public.hm_frag_order_complete('$O', array['processing','refunded'], null, 'x')" >/dev/null 2>&1; then fail "completed a refunded order"; fi
[ "$(q "select status from fragment_orders where id='$O'")" = "refunded" ] || fail "status changed"
echo "ok  refunded order cannot be completed"

# 6) Complete is idempotent; a completed order is never refunded.
O2=$(q "select id from fragment_orders where price_usd = 1 limit 1")
for i in $(seq 1 10); do q "select public.hm_frag_order_complete('$O2', array['reserved'], 'h', 'ok')" >/dev/null 2>&1 & done; wait
[ "$(q "select status from fragment_orders where id='$O2'")" = "completed" ] || fail "not completed"
[ "$(q "select public.hm_frag_order_refund('$O2','x','y',array['reserved','completed'])->>'refunded'")" = "false" ] || fail "refunded a completed order"
[ "$(bal)" = "2.00" ] || fail "balance moved: $(bal)"
echo "ok  completed order is never refunded"

# 7) Ledger equals the balance.
[ "$(q "select 10 + coalesce(sum(amount),0) from balance_transactions where user_id='$U'")" = "$(bal)" ] || fail "ledger mismatch"
echo "ok  ledger matches the balance"
