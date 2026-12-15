# Tests

* `balance_atomicity.sh` — races against the money functions in Postgres:
  same idempotency key ×20, two buyers for one lot, parallel buys past zero
  balance, parallel refunds, terminal states, leases, ledger = balance.
* `purchase_flow.test.ts` — the real `api` function against real Postgres
  (through PostgREST) and a local stand-in for the LZT HTTP API that exists
  only inside the test: success, `retry_request`, sold, timeout-but-bought,
  5xx with grace period then refund, price change, insufficient funds,
  forbidden origins, foreign orders, admin settings and stats.
* `deposit_atomicity.sh` — top-up money functions: idempotent invoices, 20
  parallel copies of one transfer credited once, underpay, wrong coin,
  unknown code, late payment rate, parallel manual credit, expiry.
* `deposit_flow.test.ts` — the real `api` function with a local stand-in for
  tonapi: ton_proof (real Ed25519 signature, wrong domain/payload/key),
  USD₮ and TON invoices and transfer payloads, fake jettons, in-progress
  events, rescans, unmatched payments and manual credit.
* `sms_atomicity.sh` — SMS4You money functions: test orders never touch
  buyer balances, retail refused while sales are off, same key ×20, parallel
  cancel refunded once, completed never refunded, disabled service/country,
  webhook delivery de-duplication, ledger = balance.
* `sms_flow.test.ts` — the real `api` function with a local stand-in for the
  SMS4You API: admin-only routes, catalog sync keeps disabled flags, live price
  check, one activation for parallel requests, webhook signature and
  de-duplication, retry-sms / complete / cancel-too-early, supplier refusal,
  lost response recovered without a second purchase, token never logged.
* `rent_atomicity.sh` — Marketapp rent money functions: same key ×20 → one
  order and one debit, one payment in flight per NFT, refund guarded by the
  status the caller saw, parallel refunds once, no delivery on top of a
  refund, completion idempotent, wallet lease.
* `rent_flow.test.ts` — the real `api` function with local stand-ins for the
  Marketapp API and tonapi (a fake chain that checks the W5 wallet signature
  and applies a message only if it carries the payload Marketapp issued):
  catalog without NFT addresses, quote from the transaction, idempotent order,
  confirm via my-rented, extend, price change, dropped transaction refunded
  after validUntil, applied-but-unconfirmed → review → admin refund once,
  low wallet balance, login codes, reminders and end of rent.
* `pricing.test.ts` — markup and price-filter translation.
* `source_scrub.test.ts` — the source marketplace is not named to buyers.

## Running locally

```bash
# Postgres 16 + roles Supabase creates
initdb -D /tmp/pg -A trust && pg_ctl -D /tmp/pg -o "-p 54329 -k /tmp" start
psql -h /tmp -p 54329 -U postgres -c "create role anon; create role authenticated; create role service_role bypassrls; create role authenticator login noinherit; grant anon, service_role to authenticator;"
for f in supabase/migrations/*.sql; do psql -h /tmp -p 54329 -U postgres -v ON_ERROR_STOP=1 -f $f; done
psql -h /tmp -p 54329 -U postgres -c "grant usage on schema public to service_role; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;"

PSQL="psql -h /tmp -p 54329 -U postgres" supabase/tests/balance_atomicity.sh
deno test supabase/tests/pricing.test.ts

# PostgREST with a service_role JWT signed by PGRST_JWT_SECRET, then:
TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/purchase_flow.test.ts
TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/lzt_breaker.test.ts
```

`purchase_flow.test.ts` expects the Postgres socket in `/var/tmp/hmpg`
and PostgREST on `127.0.0.1:3000`; adjust the constants at the top if needed.
