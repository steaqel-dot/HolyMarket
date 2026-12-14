// End-to-end test of the purchase flow: real Edge Function code, real
// Postgres (via PostgREST), and a local stand-in for the LZT.Market HTTP API.
// The stand-in exists only in this test; production always calls LZT.
//
// Run: see supabase/tests/README.md

import { assert, assertEquals } from "jsr:@std/assert@1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const BOT = "123456:TEST_BOT_TOKEN";
const OUR_LZT_ID = 777;

// ------------------------------------------------ fake LZT server
type Lot = {
  item_id: number; rub_price: number; item_origin: string; state: "active" | "paid";
  buyer?: number; buy: "ok" | "retry2" | "sold" | "timeout_bought" | "error500" | "price";
  retries?: number;
};
const lots = new Map<number, Lot>();
const calls: string[] = [];
let lztBalance = "9999";
function lot(id: number, buy: Lot["buy"], origin = "personal", price = 100) {
  lots.set(id, { item_id: id, rub_price: price, item_origin: origin, state: "active", buy });
}
function itemJson(l: Lot) {
  const mine = l.buyer === OUR_LZT_ID;
  return {
    item_id: l.item_id, category_id: 1, title: `Lot ${l.item_id}`, item_state: l.state, item_origin: l.item_origin,
    price: l.rub_price, rub_price: l.rub_price, price_currency: "rub", published_date: 1700000000, view_count: 5,
    steam_game_count: 12, steam_level: 7, email_type: "native",
    guarantee: { durationPhrase: "24 часа" },
    seller: { username: "seller", sold_items_count: 10 },
    buyer: l.buyer ? { user_id: l.buyer, visitorIsBuyer: mine } : null,
    ...(mine ? { loginData: { login: `login${l.item_id}`, password: "p@ss", raw: `login${l.item_id}:p@ss` },
                emailLoginData: { login: "m@x.y", password: "mp", raw: "m@x.y:mp" } } : {}),
  };
}
const lztServer = Deno.serve({ port: 54400, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  calls.push(`${req.method} ${u.pathname}`);
  if (req.headers.get("authorization") !== "Bearer test-lzt-token") return Response.json({ errors: ["Invalid token"] }, { status: 401 });
  if (u.pathname === "/me") return Response.json({ user: { user_id: OUR_LZT_ID, username: "shop", balance: lztBalance, hold: "0", currency: "rub" } });
  if (u.pathname === "/steam") {
    assert(u.searchParams.getAll("origin[]").includes("personal"));
    assert(!u.searchParams.getAll("origin[]").includes("stealer"));
    return Response.json({ items: [...lots.values()].filter((l) => l.state === "active").map(itemJson), totalItems: lots.size, perPage: 40, hasNextPage: false });
  }
  const m = u.pathname.match(/^\/(\d+)(\/fast-buy)?$/);
  const l = m ? lots.get(Number(m[1])) : undefined;
  if (!m || !l) return Response.json({ errors: ["Ad not found."] }, { status: 404 });
  if (!m[2]) return Response.json({ item: itemJson(l), canBuyItem: l.state === "active" });

  const body = await req.json();
  if (Number(body.price) !== l.rub_price) return Response.json({ errors: ["price mismatch"] }, { status: 400 });
  if (l.state !== "active") return Response.json({ errors: ["This item is sold."] }, { status: 403 });
  switch (l.buy) {
    case "ok": l.state = "paid"; l.buyer = OUR_LZT_ID; return Response.json({ status: "ok", item: itemJson(l) });
    case "retry2":
      l.retries = (l.retries ?? 0) + 1;
      if (l.retries <= 2) return Response.json({ errors: ["retry_request"] }, { status: 403 });
      l.state = "paid"; l.buyer = OUR_LZT_ID; return Response.json({ status: "ok", item: itemJson(l) });
    case "sold": l.state = "paid"; l.buyer = 42; return Response.json({ errors: ["This item is sold."] }, { status: 403 });
    case "timeout_bought": l.state = "paid"; l.buyer = OUR_LZT_ID; await new Promise((r) => setTimeout(r, 1500)); return Response.json({ status: "ok", item: itemJson(l) });
    case "error500": return new Response("upstream error", { status: 502 });
    default: return Response.json({ errors: ["?"] }, { status: 400 });
  }
});

// ------------------------------------------- /rest/v1 → PostgREST shim
const restShim = Deno.serve({ port: 54321, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const target = REST + u.pathname.replace(/^\/rest\/v1/, "") + u.search;
  const headers = new Headers(req.headers);
  headers.delete("host");
  const r = await fetch(target, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined });
  return new Response(r.body, { status: r.status, headers: r.headers });
});

// ---------------------------------------------- function under test
const key = new Uint8Array(32); crypto.getRandomValues(key);
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54321");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_JWT);
Deno.env.set("TELEGRAM_BOT_TOKEN", BOT);
Deno.env.set("LZT_API_TOKEN", "test-lzt-token");
Deno.env.set("LZT_API_BASE", "http://127.0.0.1:54400");
Deno.env.set("CREDENTIALS_KEY", btoa(String.fromCharCode(...key)));
Deno.env.set("ADMIN_TELEGRAM_IDS", "1");
Deno.env.set("CRON_SECRET", "cron-secret-123");
Deno.env.set("LZT_BUY_TIMEOUT_MS", "700");
Deno.env.set("LZT_BUY_RETRY_WINDOW_MS", "8000");
Deno.env.set("TONAPI_BASE", "http://127.0.0.1:54411");

// ------------------------------------------------ fake tonapi (rates only)
// TON = $2 = 200 ₽ → 100 ₽ per $1, so a 100 ₽ lot costs the shop $1.00.
let rateCalls = 0;
const tonapiServer = Deno.serve({ port: 54411, onListen() {} }, (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/v2/rates") {
    rateCalls++;
    return Response.json({ rates: { TON: { prices: { USD: 2, RUB: 200 } } } });
  }
  return Response.json({ error: "unexpected" }, { status: 500 });
});

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");

async function initData(tgId: number) {
  return await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}` }) }, BOT);
}
async function call(tgId: number | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (tgId) headers["x-telegram-init-data"] = await initData(tgId);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const p = new Deno.Command("psql", { args: ["-h", "/var/tmp/hmpg", "-p", "54329", "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" });
  const o = await p.output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}
async function balance(tgId: number) { return Number(await sql(`select balance from users where telegram_id=${tgId}`)); }
const key16 = () => crypto.randomUUID();

// --------------------------------------------------------------- tests
Deno.test({ name: "purchase flow", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate account_order_events, balance_transactions, account_orders, lzt_api_errors, lzt_cache, lzt_rate_buckets, account_hidden_items, users cascade");
  lot(1001, "ok"); lot(1002, "retry2"); lot(1003, "sold"); lot(1004, "timeout_bought");
  lot(1005, "error500"); lot(1006, "ok"); lot(1007, "ok", "stealer"); lot(1008, "ok");
  await sql(`insert into app_settings(key, value) values ('accounts.pricing', '{"markup_percent":15,"min_markup":0.15,"max_markup":75}')
             on conflict (key) do update set value = excluded.value`);

  await t.step("auth is required and forged initData is rejected", async () => {
    assertEquals((await call(null, "GET", "/me")).status, 401);
    const forged = (await initData(5)).replace(/hash=[0-9a-f]+/, "hash=" + "0".repeat(64));
    const r = await handle(new Request("http://fn/api/me", { headers: { "x-telegram-init-data": forged } }));
    assertEquals(r.status, 401);
  });

  const U = 5001;
  await t.step("admin tops up balance (idempotent)", async () => {
    await call(U, "GET", "/me");
    const uid = await sql(`select id from users where telegram_id=${U}`);
    assertEquals((await call(U, "POST", `/admin/users/${uid}/balance`, { amount: 10, idempotencyKey: "topup-0001" })).status, 403);
    const k = key16();
    assertEquals((await call(1, "POST", `/admin/users/${uid}/balance`, { amount: 10, idempotencyKey: k })).status, 200);
    assertEquals((await call(1, "POST", `/admin/users/${uid}/balance`, { amount: 10, idempotencyKey: k })).status, 200);
    assertEquals(await balance(U), 10);
  });

  await t.step("catalog hides stolen-origin and hidden lots, applies markup", async () => {
    await call(1, "POST", "/admin/hidden", { itemId: 1008, reason: "test" });
    const r = await call(U, "GET", "/accounts/search?category=steam");
    assertEquals(r.status, 200);
    const ids = r.body.items.map((i: { id: number }) => i.id);
    assert(!ids.includes(1007), "stealer lot listed");
    assert(!ids.includes(1008), "hidden lot listed");
    assert(ids.includes(1001));
    assertEquals(r.body.items[0].price, 1.15); // 100 ₽ = $1.00, + 15 %
    assert(rateCalls >= 1);
    assertEquals((await call(U, "GET", "/accounts/items/1007")).status, 404);
    assertEquals((await call(U, "GET", "/accounts/items/1008")).status, 404);
  });

  await t.step("successful purchase; double tap does not double charge", async () => {
    const k = key16();
    const [a, b] = await Promise.all([
      call(U, "POST", "/accounts/purchase", { itemId: 1001, expectedPrice: 1.15, idempotencyKey: k }),
      call(U, "POST", "/accounts/purchase", { itemId: 1001, expectedPrice: 1.15, idempotencyKey: k }),
    ]);
    assertEquals(a.body.order.id, b.body.order.id);
    const fin = (await call(U, "GET", `/accounts/orders/${a.body.order.id}`)).body.order;
    assertEquals(fin.status, "completed");
    assertEquals(fin.credentials.login, "login1001");
    assertEquals(fin.credentials.email.login, "m@x.y");
    assertEquals(await balance(U), 8.85);
    // LZT is paid in RUB at the lot's rub_price; the order keeps both currencies.
    assertEquals(await sql(`select cost_amount||'/'||price_amount||'/'||lzt_cost||'/'||fx_rate from account_orders where id='${fin.id}'`), "1.00/1.15/100.00/100.000000");
    assertEquals(calls.filter((c) => c === "POST /1001/fast-buy").length, 1);
    // credentials are encrypted at rest
    const enc = await sql(`select credentials_enc from account_orders where id='${fin.id}'`);
    assert(enc.startsWith("v1.") && !enc.includes("login1001"));
  });

  await t.step("retry_request is repeated until success", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1002, expectedPrice: 1.15, idempotencyKey: key16() });
    assertEquals(r.body.order.status, "completed");
    assertEquals(calls.filter((c) => c === "POST /1002/fast-buy").length, 3);
    assertEquals(await balance(U), 7.7);
  });

  await t.step("price changed → 409, nothing charged", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1006, expectedPrice: 1.1, idempotencyKey: key16() });
    assertEquals(r.status, 409);
    assertEquals(r.body.error.code, "price_changed");
    assertEquals(r.body.error.price, 1.15);
    assertEquals(await balance(U), 7.7);
  });

  await t.step("sold to someone else → refunded automatically", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1003, expectedPrice: 1.15, idempotencyKey: key16() });
    assertEquals(r.body.order.status, "refunded");
    assertEquals(await balance(U), 7.7);
  });

  await t.step("timeout but LZT completed → verified and completed, not refunded", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1004, expectedPrice: 1.15, idempotencyKey: key16() });
    // fast-buy timed out; the immediate verification finds the lot bought by us
    assertEquals(r.body.order.status, "completed");
    assertEquals(await sql(`select count(*) from account_order_events where order_id='${r.body.order.id}' and status='pending_verification'`), "1");
    const p = await call(U, "GET", `/accounts/orders/${r.body.order.id}`);
    assertEquals(p.body.order.status, "completed");
    assertEquals(p.body.order.credentials.login, "login1004");
    assertEquals(await balance(U), 6.55);
  });

  await t.step("5xx and lot not bought → stays pending during grace, refunded after", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1005, expectedPrice: 1.15, idempotencyKey: key16() });
    assertEquals(r.body.order.status, "pending_verification");
    assertEquals(await balance(U), 5.4);
    assertEquals((await call(U, "GET", `/accounts/orders/${r.body.order.id}`)).body.order.status, "pending_verification");
    await sql(`update account_orders set last_attempt_at = now() - interval '10 minutes' where id='${r.body.order.id}'`);
    const cron = await handle(new Request("http://fn/api/cron/reconcile", { method: "POST", headers: { "x-cron-secret": "cron-secret-123" } }));
    assertEquals(cron.status, 200);
    assertEquals(await sql(`select status from account_orders where id='${r.body.order.id}'`), "refunded");
    assertEquals(await balance(U), 6.55);
  });

  await t.step("insufficient funds → 402, nothing charged", async () => {
    lot(2001, "ok", "personal", 5000);
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 2001, expectedPrice: 57.5, idempotencyKey: key16() });
    assertEquals(r.status, 402);
    assertEquals(await balance(U), 6.55);
  });

  await t.step("shop LZT balance too low → 503 before the buyer is charged", async () => {
    lztBalance = "50";
    await sql("delete from lzt_cache where key='lzt:me'");
    const before = await balance(U);
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1006, expectedPrice: 1.15, idempotencyKey: key16() });
    assertEquals(r.status, 503);
    assertEquals(r.body.error.code, "lzt_funds");
    assertEquals(await balance(U), before);
    assertEquals(calls.filter((c) => c === "POST /1006/fast-buy").length, 0);
    lztBalance = "9999";
    await sql("delete from lzt_cache where key='lzt:me'");
  });

  await t.step("stolen-origin lot cannot be bought even by id", async () => {
    const r = await call(U, "POST", "/accounts/purchase", { itemId: 1007, expectedPrice: 1.15, idempotencyKey: key16() });
    assertEquals(r.status, 404);
  });

  await t.step("another user cannot read someone else's order", async () => {
    const oid = await sql(`select id from account_orders where lzt_item_id=1001`);
    assertEquals((await call(9999, "GET", `/accounts/orders/${oid}`)).status, 404);
  });

  await t.step("admin: stats, errors, markup settings", async () => {
    const s = await call(1, "PUT", "/admin/settings", { pricing: { markup_percent: 10, min_markup: 0.5, max_markup: 0.4 } });
    assertEquals(s.status, 400);
    assertEquals((await call(1, "PUT", "/admin/settings", { pricing: { markup_percent: 10, min_markup: 0.2, max_markup: 10 } })).status, 200);
    await sql("delete from lzt_cache");
    const r = await call(U, "GET", "/accounts/search?category=steam");
    const lot1006 = r.body.items.find((i: { id: number }) => i.id === 1006);
    assertEquals(lot1006.price, 1.2); // $1 + max(10 %, $0.20)
    // price filter in USD reaches LZT as RUB
    const f = await call(U, "GET", "/accounts/search?category=steam&pmin=1.2&pmax=1.2");
    assert(f.body.items.some((i: { id: number }) => i.id === 1006));
    assertEquals((await call(U, "GET", "/accounts/search?category=steam&pmax=1.19")).body.items.length, 0);
    const ov = await call(1, "GET", "/admin/overview");
    assertEquals(ov.body.stats.all.completed_count, 3);
    assertEquals(Number(ov.body.stats.all.profit), 0.45);
    assertEquals(ov.body.lzt.balanceUsd, 99.99); // 9999 ₽ at 100 ₽/$
    const errs = await call(1, "GET", "/admin/errors");
    assert(errs.body.errors.length >= 1);
    assert(!JSON.stringify(errs.body).includes("p@ss"), "secrets leaked into error log");
  });

  await t.step("admin: LZT balance and deposit link", async () => {
    await sql("delete from app_settings where key = 'lzt.alerts'");
    const b = await call(1, "GET", "/admin/lzt");
    assertEquals(b.status, 200);
    assertEquals(b.body.lzt.balanceUsd, 99.99);
    assertEquals(b.body.stale, false);
    const owed = Number(b.body.owedUsd);
    assertEquals(b.body.needUsd, Math.max(0, Math.round((owed - 99.99) * 100) / 100));
    assert(b.body.depositUrl.startsWith("https://lzt.market/"));
    assertEquals((await call(U, "GET", "/admin/lzt")).status, 403);
    assertEquals((await call(1, "PUT", "/admin/lzt/deposit-url", { depositUrl: "https://evil.example/pay" })).status, 400);
    assertEquals((await call(1, "PUT", "/admin/lzt/deposit-url", { depositUrl: "https://lolz.live/market/balance/deposit" })).status, 200);
    assertEquals((await call(1, "GET", "/admin/lzt")).body.depositUrl, "https://lolz.live/market/balance/deposit");
    // saving the alert threshold keeps the link
    assertEquals((await call(1, "PUT", "/admin/payments/config", { alerts: { lowBalanceUsd: 5 } })).status, 200);
    const after = await call(1, "GET", "/admin/lzt");
    assertEquals(after.body.depositUrl, "https://lolz.live/market/balance/deposit");
    assertEquals(after.body.lowBalanceUsd, 5);
  });

  await t.step("ledger equals balances", async () => {
    assertEquals(await sql("select count(*) from users u where u.balance <> coalesce((select sum(amount) from balance_transactions t where t.user_id=u.id),0)"), "0");
  });

  await lztServer.shutdown();
  await tonapiServer.shutdown();
  await restShim.shutdown();
});
