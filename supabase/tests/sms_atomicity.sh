#!/usr/bin/env bash
# Tests for SMS4You orders (hm_sms_* functions): no buyer charge while sales
# are off, no double debit, refund exactly once, webhook de-duplication.
# Usage: PSQL="psql -h <host> -p <port> -U postgres" ./sms_atomicity.sh
# Runs against a throwaway database that already has the migrations applied.
set -euo pipefail
P=${PSQL:?set PSQL}
q() { $P -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*"; exit 1; }

q "truncate public.sms_webhook_deliveries, public.sms_messages, public.sms_order_events, public.sms_orders,
   public.sms_services, public.sms_countries, public.balance_transactions cascade"
q "update public.app_settings set value = '{\"sales_enabled\": false}' where key = 'sms.config'"
U=$(q "select id from public.hm_upsert_user(3001,'s1','S',null,'ru',null)")
q "update users set balance = 10 where id = '$U'"
bal() { q "select balance from users where id='$U'"; }
create() { # key mode cost price
  q "select public.hm_sms_order_create('$U','$1','$2',10,20,'Telegram','Germany',$3,$4,'{}')->>'order_id'"
}
sync() { # order status
  q "select public.hm_sms_order_sync('$1','act-$1','$2','+49123',0.1,false,null,null,'sms')->>'status'"
}

# 1) Test orders never touch the buyer balance.
T=$(create key-test-0001 test 0.10 0.15)
[ "$(bal)" = "10.00" ] || fail "test order charged the buyer"
[ "$(q "select charged from sms_orders where id='$T'")" = "f" ] || fail "test order marked charged"
echo "ok  test order: buyer balance untouched"

# 2) Retail is refused while sales are disabled, and nothing is written.
if q "select public.hm_sms_order_create('$U','key-retail-0001','retail',10,20,'T','G',0.10,0.15,'{}')" >/dev/null 2>&1; then
  fail "retail order created while sales are disabled"
fi
[ "$(q "select count(*) from sms_orders where mode='retail'")" = "0" ] || fail "retail row written"
[ "$(bal)" = "10.00" ] || fail "balance changed"
echo "ok  retail refused while sales_enabled = false"

# 3) With sales on: the same key 20x in parallel -> one order, one debit.
q "update public.app_settings set value = '{\"sales_enabled\": true}' where key = 'sms.config'"
for i in $(seq 1 20); do create key-retail-0002 retail 0.10 0.15 >/dev/null 2>&1 & done; wait
[ "$(q "select count(*) from sms_orders where mode='retail'")" = "1" ] || fail "duplicate orders"
[ "$(bal)" = "9.85" ] || fail "double debit: $(bal)"
[ "$(q "select count(*) from balance_transactions where kind='sms_purchase'")" = "1" ] || fail "ledger rows"
R=$(q "select id from sms_orders where mode='retail'")
echo "ok  same request x20 in parallel -> one order, debited once (9.85)"

# 4) Not enough money -> refused, nothing written.
if q "select public.hm_sms_order_create('$U','key-retail-0003','retail',10,20,'T','G',10,50,'{}')" >/dev/null 2>&1; then
  fail "order beyond balance"
fi
[ "$(bal)" = "9.85" ] || fail "balance changed on refusal"
echo "ok  insufficient funds refused"

# 5) Cancelled (webhook + poll + manual, in parallel) -> refunded exactly once.
[ "$(sync "$R" waiting)" = "waiting" ] || fail "waiting"
for i in $(seq 1 10); do sync "$R" Cancelled >/dev/null 2>&1 & q "select public.hm_sms_order_refund('$R','cancelled',null,'x')" >/dev/null 2>&1 & done; wait
[ "$(bal)" = "10.00" ] || fail "refund amount $(bal)"
[ "$(q "select count(*) from balance_transactions where kind='sms_refund'")" = "1" ] || fail "refund rows"
[ "$(q "select status from sms_orders where id='$R'")" = "cancelled" ] || fail "status"
[ "$(sync "$R" received)" = "cancelled" ] || fail "terminal state changed"
echo "ok  cancelled x20 in parallel -> refunded once, terminal state kept"

# 6) Completed order is never refunded.
C=$(create key-retail-0004 retail 0.10 0.15)
sync "$C" waiting >/dev/null
[ "$(q "select public.hm_sms_add_message('$C','S-1','123','code 123','Tg',now(),'webhook')")" = "t" ] || fail "msg insert"
[ "$(q "select public.hm_sms_add_message('$C','S-1','123','code 123','Tg',now(),'poll')")" = "f" ] || fail "msg duplicate"
[ "$(q "select status from sms_orders where id='$C'")" = "received" ] || fail "received status"
[ "$(sync "$C" completed)" = "completed" ] || fail "completed"
q "select public.hm_sms_order_refund('$C','cancelled',null,'x')" >/dev/null
[ "$(bal)" = "9.85" ] || fail "completed order refunded"
echo "ok  SMS stored once, completed order not refunded"

# 7) Supplier refused to create -> failed + refund.
F=$(create key-retail-0005 retail 0.10 0.15)
q "select public.hm_sms_order_refund('$F','failed','no_numbers','Нет номеров')" >/dev/null
[ "$(bal)" = "9.85" ] || fail "failed not refunded: $(bal)"
echo "ok  failed creation refunded"

# 8) Disabled service / country refused.
q "insert into sms_services (provider, service_id, name, disabled) values ('sms4you', 10, 'Telegram', true)"
if create key-test-0006 test 0.1 0.15 >/dev/null 2>&1; then fail "disabled service accepted"; fi
q "update sms_services set disabled = false"
q "insert into sms_countries (provider, country_id, name, disabled) values ('sms4you', 20, 'Germany', true)"
if create key-test-0007 test 0.1 0.15 >/dev/null 2>&1; then fail "disabled country accepted"; fi
echo "ok  disabled service and country refused"

# 9) Webhook delivery de-duplication.
[ "$(q "select public.hm_sms_webhook_begin('d-1','activation.sms.received','{}')")" = "new" ] || fail "new"
[ "$(q "select public.hm_sms_webhook_begin('d-1','activation.sms.received','{}')")" = "retry" ] || fail "retry"
q "select public.hm_sms_webhook_finish('d-1','processed',null)"
[ "$(q "select public.hm_sms_webhook_begin('d-1','activation.sms.received','{}')")" = "duplicate" ] || fail "dup"
echo "ok  webhook deliveries de-duplicated"

# 10) Ledger equals balance.
[ "$(q "select balance - 10 = coalesce((select sum(amount) from balance_transactions where user_id='$U'),0) from users where id='$U'")" = "t" ] || fail "ledger mismatch"
q "update public.app_settings set value = '{\"sales_enabled\": false}' where key = 'sms.config'"
echo "ALL SMS TESTS PASSED"
