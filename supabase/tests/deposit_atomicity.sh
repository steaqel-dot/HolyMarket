#!/usr/bin/env bash
# Tests for crediting TON / USDT deposits (hm_deposit_* functions).
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./deposit_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.chain_payments, public.deposit_invoices, public.ton_wallets, public.account_order_events,
   public.balance_transactions, public.account_orders, public.users cascade"
U1=$(q "select id from public.hm_upsert_user(2001,'d1','A',null,'ru',null)")
U2=$(q "select id from public.hm_upsert_user(2002,'d2','B',null,'ru',null)")
SHOP="0:$(printf 'a%.0s' $(seq 1 64))"

inv() { # user key code asset rub units rate expires
  q "select (public.hm_deposit_create('$1','$2','$3','$4',$5,$6,$7,'$SHOP',null,$8))->>'invoice_id'"
}
apply() { # tx code asset units current_rate occurred
  q "select public.hm_deposit_apply_payment('$1','$3',$4,'0:ff','pay $2',$( [ -n "$2" ] && echo "'$2'" || echo null ),1,${6:-now()},$5)->>'status'"
}
bal() { q "select balance from users where id='$1'"; }

# 1) Invoice creation is idempotent per key.
I1=$(inv "$U1" key-aaaaaaaa HMAAAAAAA1 usdt 1000 10000000 100 "now()+interval '30 min'")
I1b=$(inv "$U1" key-aaaaaaaa HMAAAAAAA1 usdt 1000 10000000 100 "now()+interval '30 min'")
[ "$I1" = "$I1b" ] || fail "invoice not idempotent"
echo "ok  invoice creation idempotent"

# 2) The same transfer seen 20 times in parallel is credited once.
for i in $(seq 1 20); do apply usdt:tx1 HMAAAAAAA1 usdt 10000000 100 >/dev/null 2>&1 & done; wait
[ "$(bal "$U1")" = "1000.00" ] || fail "double credit: $(bal "$U1")"
[ "$(q "select count(*) from balance_transactions where user_id='$U1' and kind='deposit'")" = "1" ] || fail "ledger rows"
[ "$(q "select status from deposit_invoices where id='$I1'")" = "paid" ] || fail "invoice not paid"
echo "ok  same transfer x20 in parallel -> credited once (1000.00)"

# 3) Underpayment credits proportionally at the locked rate (5 USDT * 100 = 500).
I2=$(inv "$U2" key-bbbbbbbb HMBBBBBBB2 usdt 1000 10000000 100 "now()+interval '30 min'")
[ "$(apply usdt:tx2 HMBBBBBBB2 usdt 5000000 100)" = "credited" ] || fail "underpay status"
[ "$(bal "$U2")" = "500.00" ] || fail "underpay amount $(bal "$U2")"
echo "ok  underpayment credited proportionally"

# 4) Wrong coin for the invoice -> unmatched, nothing credited.
[ "$(apply ton:tx3 HMBBBBBBB2 ton 1000000000 300)" = "unmatched" ] || fail "asset mismatch"
[ "$(bal "$U2")" = "500.00" ] || fail "asset mismatch credited"
echo "ok  wrong coin -> unmatched"

# 5) Unknown code / no code -> unmatched.
[ "$(apply ton:tx4 HMZZZZZZZZ ton 1000000000 300)" = "unmatched" ] || fail "unknown code"
[ "$(apply ton:tx5 "" ton 1000000000 300)" = "unmatched" ] || fail "no code"
echo "ok  unknown / missing code -> unmatched"

# 6) Late payment uses the lower of locked and current rate.
I3=$(inv "$U1" key-cccccccc HMCCCCCCC3 ton 300 1000000000 300 "now()-interval '1 min'")
[ "$(apply ton:tx6 HMCCCCCCC3 ton 1000000000 250)" = "credited" ] || fail "late status"
[ "$(bal "$U1")" = "1250.00" ] || fail "late rate: $(bal "$U1")"
I4=$(inv "$U1" key-dddddddd HMDDDDDDD4 ton 300 1000000000 300 "now()-interval '1 min'")
[ "$(apply ton:tx7 HMDDDDDDD4 ton 1000000000 null)" = "unmatched" ] || fail "late without rate must wait"
echo "ok  late payment: min(locked, current) rate; without a rate it waits for an admin"

# 7) Manual credit of an unmatched payment: once only, even in parallel.
PID=$(q "select id from chain_payments where tx_key='ton:tx5'")
for i in $(seq 1 10); do q "select public.hm_deposit_manual_credit($PID,'$U2',300,1,'manual')" >/dev/null 2>&1 & done; wait
[ "$(bal "$U2")" = "800.00" ] || fail "manual credit not once: $(bal "$U2")"
[ "$(q "select status from chain_payments where id=$PID")" = "manual_credited" ] || fail "manual status"
echo "ok  manual credit of unmatched payment applied exactly once"

# 8) Ledger matches balances.
for U in "$U1" "$U2"; do
  [ "$(q "select coalesce(sum(amount),0) from balance_transactions where user_id='$U'")" = "$(bal "$U")" ] || fail "ledger mismatch $U"
done
echo "ok  ledger sum equals balance for every user"

# 9) Expiry.
q "select public.hm_deposit_create('$U2','key-eeeeeeee','HMEEEEEEE5','ton',100,1,100,'$SHOP',null,now()-interval '1 second')" >/dev/null
[ "$(q "select public.hm_deposit_expire()")" -ge 1 ] || fail "expire"
echo "ok  pending invoices expire"
echo "ALL DEPOSIT TESTS PASSED"
