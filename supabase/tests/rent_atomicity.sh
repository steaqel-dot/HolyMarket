#!/usr/bin/env bash
# Tests for Marketapp rent orders (hm_rent_* functions): one order and one
# debit per request, one payment in flight per NFT, refund exactly once, no
# delivery on top of a refund, wallet lease.
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./rent_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.rent_order_events, public.rent_orders, public.rentals, public.balance_transactions cascade"
q "update public.rent_wallet_lock set holder = null, locked_until = 'epoch', pending_seqno = null, pending_until = null"
U=$(q "select id from public.hm_upsert_user(4001,'r1','R',null,'ru',null)")
V=$(q "select id from public.hm_upsert_user(4002,'r2','R',null,'ru',null)")
q "update users set balance = 50 where id in ('$U','$V')"
bal() { q "select balance from users where id='$1'"; }
create() { # user key nft price
  q "select public.hm_rent_order_create('$1','$2','rent',null,'gifts','$3','Gift','',null,3,1000000000,3070000000,5,15.35,$4,'{}','{}',now()+interval '5 minutes')->>'order_id'"
}

# 1) Same key x20 in parallel -> one order, one debit.
for i in $(seq 1 20); do create "$U" key-rent-0001 0:aa 16.89 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from rent_orders")" = "1" ] || fail "duplicate orders"
[ "$(bal "$U")" = "33.11" ] || fail "double debit: $(bal "$U")"
[ "$(q "select count(*) from balance_transactions where kind='rent_purchase'")" = "1" ] || fail "ledger rows"
O=$(q "select id from rent_orders")
echo "ok  same request x20 in parallel -> one order, debited once"

# 2) Two buyers race for the same NFT -> one order in flight.
for i in $(seq 1 10); do create "$V" "key-race-$i-000" 0:bb 5 >/dev/null 2>&1 & create "$U" "key-race-u$i-00" 0:bb 5 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from rent_orders where nft_address='0:bb'")" = "1" ] || fail "two payments in flight for one NFT"
echo "ok  one payment in flight per NFT"

# 3) Insufficient funds -> refused, nothing written.
if create "$V" key-poor-0001 0:cc 500 >/dev/null 2>&1; then fail "order beyond balance"; fi
[ "$(q "select count(*) from rent_orders where nft_address='0:cc'")" = "0" ] || fail "row written"
echo "ok  insufficient funds refused"

# 4) Refund guarded by the status the caller saw.
q "update rent_orders set status='sending' where id='$O'"
[ "$(q "select public.hm_rent_order_refund('$O','x','y',array['reserved'])->>'refunded'")" = "false" ] || fail "refunded an order that moved on"
[ "$(bal "$U")" = "33.11" ] || fail "balance changed"
echo "ok  refund skipped when the order was sent meanwhile"

# 5) Parallel refunds -> exactly once.
for i in $(seq 1 10); do q "select public.hm_rent_order_refund('$O','tx_not_applied','x',array['sending'])" >/dev/null 2>&1 & done; wait
[ "$(bal "$U")" = "50.00" ] || fail "refund amount $(bal "$U")"
[ "$(q "select count(*) from balance_transactions where kind='rent_refund'")" = "1" ] || fail "refund rows"
echo "ok  refunded exactly once"

# 6) Never deliver on top of a refund.
if q "select public.hm_rent_order_complete('$O', now() + interval '3 days', null)" >/dev/null 2>&1; then fail "completed a refunded order"; fi
[ "$(q "select count(*) from rentals")" = "0" ] || fail "rental created"
echo "ok  refunded order cannot be completed"

# 7) Complete is idempotent; a completed order is never refunded.
O2=$(q "select id from rent_orders where nft_address='0:bb'")
for i in $(seq 1 10); do q "select public.hm_rent_order_complete('$O2', now() + interval '3 days', null)" >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from rentals where nft_address='0:bb'")" = "1" ] || fail "rental rows"
[ "$(q "select public.hm_rent_order_refund('$O2','x','y',null)->>'refunded'")" = "false" ] || fail "refunded a completed order"
echo "ok  completion idempotent; completed order never refunded"

# 8) Wallet lease: one holder at a time.
[ "$(q "select public.hm_rent_wallet_acquire('a', 60)")" = "t" ] || fail "acquire"
[ "$(q "select public.hm_rent_wallet_acquire('b', 60)")" = "f" ] || fail "second holder"
q "select public.hm_rent_wallet_release('a')"
[ "$(q "select public.hm_rent_wallet_acquire('b', 60)")" = "t" ] || fail "after release"
q "select public.hm_rent_wallet_release('b')"
echo "ok  wallet lease"

echo "ALL OK"
