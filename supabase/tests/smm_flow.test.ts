// End-to-end test of the AutoSMO («Накрутка») integration: real Edge Function
// code, real Postgres (via PostgREST), and a local stand-in for the AutoSMO
// API v2 that follows the published reference (POST, form body, JSON back,
// refusals as { error }). The stand-in exists only in this test; production
// always calls https://autosmo.com/api/v2. No real orders are placed.
//
// Run: TEST_SERVICE_JWT=<jwt> TEST_PG_HOST=/var/tmp/smmsock TEST_PG_PORT=54331 \
//      TEST_POSTGREST_URL=http://127.0.0.1:3001 deno test -A supabase/tests/smm_flow.test.ts

import { assert, assertEquals } from "jsr:@std/assert@1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const PG_HOST = Deno.env.get("TEST_PG_HOST") ?? "/var/tmp/hmpg";
const PG_PORT = Deno.env.get("TEST_PG_PORT") ?? "54329";
const BOT = "123456:TEST_BOT_TOKEN";
const KEY = "smo-test-key-7f3a9c";
const ADMIN = 1, BUYER = 5;

// ---------------------------------------------- fake AutoSMO server
type Ord = { id: number; service: number; link: string; quantity: number; status: string; remains: number; charge: string };
const orders = new Map<number, Ord>();
const calls: { action: string; params: Record<string, string> }[] = [];
let nextId = 900001;
let addMode: "ok" | "no_funds" | "lost" | "slow" = "ok";
let catalog = [
  { service: 101, name: "Telegram Members [Real]", type: "Default", category: "Telegram Members", rate: "1.50", min: "100", max: "10000", refill: true, cancel: true },
  { service: 102, name: "Telegram Post Views", type: "Default", category: "Telegram Views", rate: "0.02", min: "10", max: "100000", refill: false, cancel: false },
  { service: 201, name: "Instagram Followers", type: "Default", category: "Instagram Followers", rate: "0.90", min: "50", max: "5000", refill: true, cancel: true },
  { service: 202, name: "Instagram Custom Comments", type: "Custom Comments", category: "Instagram Comments", rate: "8", min: "10", max: "1500", refill: false, cancel: true },
  { service: 301, name: "TikTok Likes", type: "Default", category: "TikTok Likes", rate: "0.56", min: "100", max: "50000", refill: false, cancel: false },
  { service: 401, name: "YouTube Views", type: "Default", category: "YouTube Views", rate: "0.37", min: "500", max: "1000000", refill: false, cancel: false },
  { service: 501, name: "Spotify Plays", type: "Default", category: "Spotify Plays", rate: "0.12", min: "1000", max: "100000", refill: false, cancel: false },
];

const smo = Deno.serve({ port: 54440, onListen() {} }, async (req) => {
  if (req.method !== "POST" || new URL(req.url).pathname !== "/api/v2") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const f = new URLSearchParams(await req.text());
  const params = Object.fromEntries(f);
  calls.push({ action: params.action, params });
  if (params.key !== KEY) return Response.json({ error: "Invalid API key" });
  switch (params.action) {
    case "services": return Response.json(catalog);
    case "balance": return Response.json({ balance: "100.84292", currency: "USD" });
    case "add": {
      if (addMode === "no_funds") return Response.json({ error: "Not enough funds on balance" });
      const svc = catalog.find((s) => s.service === Number(params.service));
      if (!svc) return Response.json({ error: "Incorrect service ID" });
      const q = Number(params.quantity);
      if (q < Number(svc.min) || q > Number(svc.max)) return Response.json({ error: "Quantity out of range" });
      const o: Ord = { id: nextId++, service: svc.service, link: params.link, quantity: q, status: "Pending", remains: q, charge: (Number(svc.rate) * q / 1000).toFixed(5) };
      orders.set(o.id, o);
      if (addMode === "lost") return new Response("Bad gateway", { status: 502 });
      if (addMode === "slow") { await new Promise((r) => setTimeout(r, 1500)); }
      return Response.json({ order: o.id });
    }
    case "status": {
      const st = (o: Ord) => ({ charge: o.charge, start_count: "120", status: o.status, remains: String(o.remains), currency: "USD" });
      if (params.orders) {
        const out: Record<string, unknown> = {};
        for (const id of params.orders.split(",")) { const o = orders.get(Number(id)); out[id] = o ? st(o) : { error: "Incorrect order ID" }; }
        return Response.json(out);
      }
      const o = orders.get(Number(params.order));
      return o ? Response.json(st(o)) : Response.json({ error: "Incorrect order ID" });
    }
    case "cancel": return Response.json(params.orders.split(",").map((id) => ({ order: Number(id), cancel: orders.has(Number(id)) ? 1 : { error: "Incorrect order ID" } })));
    case "refill": return orders.has(Number(params.order)) ? Response.json({ refill: "55" }) : Response.json({ error: "Incorrect order ID" });
    case "refill_status": return Response.json({ status: "Completed" });
  }
  return Response.json({ error: "Incorrect request" });
});

// ------------------------------------------- PostgREST shim + env
const restShim = Deno.serve({ port: 54324, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const headers = new Headers(req.headers);
  headers.delete("host");
  const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, "") + u.search, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined });
  return new Response(r.body, { status: r.status, headers: r.headers });
});
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54324");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_JWT);
Deno.env.set("TELEGRAM_BOT_TOKEN", BOT);
Deno.env.set("ADMIN_TELEGRAM_IDS", String(ADMIN));
Deno.env.set("AUTOSMO_API_KEY", KEY);
Deno.env.set("AUTOSMO_API_URL", "http://127.0.0.1:54440/api/v2");
Deno.env.set("AUTOSMO_TIMEOUT_MS", "800");

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");
const { reconcileSmm } = await import("../functions/api/lib/smm.ts");

async function call(tgId: number | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (tgId) headers["x-telegram-init-data"] = await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}` }) }, BOT);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const o = await new Deno.Command("psql", { args: ["-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" }).output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}
const balance = async () => Number(await sql(`select balance from users where telegram_id = ${BUYER}`));
const adds = () => calls.filter((c) => c.action === "add").length;
const key = () => crypto.randomUUID().replace(/-/g, "");

Deno.test({ name: "autosmo flow", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate smm_order_events, smm_orders, smm_api_errors, smm_services, lzt_rate_buckets, balance_transactions, users cascade");
  await sql(`update app_settings set value = '{"enabled": false, "markup_percent": 30, "min_price": 0.05}' where key = 'smm.config'`);
  await sql(`delete from app_settings where key = 'smm.sync'`);
  await call(BUYER, "GET", "/me");
  await sql(`update users set balance = 20 where telegram_id = ${BUYER}`);

  await t.step("admin only", async () => {
    assertEquals((await call(BUYER, "GET", "/admin/smm/overview")).status, 403);
    assertEquals((await call(null, "GET", "/admin/smm/overview")).status, 401);
  });

  await t.step("overview: supplier balance over a POST form with the key in the body", async () => {
    const r = await call(ADMIN, "GET", "/admin/smm/overview");
    assertEquals(r.status, 200);
    assertEquals(r.body.connection.ok, true);
    assertEquals(r.body.connection.balance, 100.84292);
    assertEquals(r.body.config.enabled, false);
    assert(JSON.stringify(r.body).indexOf(KEY) < 0, "key never returned");
  });

  await t.step("catalogue sync: platforms, flags kept on re-sync, removed services", async () => {
    const r = await call(ADMIN, "POST", "/admin/smm/sync");
    assertEquals(r.status, 200);
    assertEquals(r.body.total, 7);
    assertEquals(await sql("select string_agg(service_id||':'||platform, ',' order by service_id) from smm_services"),
      "101:telegram,102:telegram,201:instagram,202:instagram,301:tiktok,401:youtube,501:spotify");
    assertEquals((await call(ADMIN, "PUT", "/admin/smm/services/102", { hidden: true })).status, 200);
    catalog = catalog.filter((s) => s.service !== 401);
    catalog[0] = { ...catalog[0], rate: "1.60" };
    await call(ADMIN, "POST", "/admin/smm/sync");
    assertEquals(await sql("select hidden from smm_services where service_id = 102"), "t");
    assertEquals(await sql("select available from smm_services where service_id = 401"), "f");
    assertEquals(await sql("select rate from smm_services where service_id = 101"), "1.600000");
  });

  await t.step("sales off: buyers see nothing", async () => {
    assertEquals((await call(BUYER, "GET", "/smm/meta")).body.enabled, false);
    assertEquals((await call(BUYER, "GET", "/smm/services?platform=telegram")).status, 503);
    assertEquals((await call(ADMIN, "PUT", "/admin/smm/settings", { enabled: true })).status, 200);
  });

  await t.step("buyer catalogue: only link+quantity services, retail = rate + markup", async () => {
    const m = await call(BUYER, "GET", "/smm/meta");
    assertEquals(m.body.enabled, true);
    assertEquals(m.body.platforms.filter((p: { id: string; count: number }) => ["telegram", "instagram", "tiktok", "youtube"].includes(p.id)).map((p: { id: string; count: number }) => `${p.id}:${p.count}`).join(","), "telegram:1,instagram:1,tiktok:1,youtube:0");
    const s = await call(BUYER, "GET", "/smm/services?platform=instagram");
    assertEquals(s.body.services.length, 1); // custom comments are not sold
    assertEquals(s.body.services[0].per1000, 1.17); // 0.90 * 1.3
    assert(!("rate" in s.body.services[0]), "supplier price not exposed");
  });

  await t.step("validation: price from the server, link per platform, quantity bounds", async () => {
    const q = await call(BUYER, "POST", "/smm/quote", { service: 101, quantity: 1000 });
    assertEquals(q.body.price, 2.08); // 1.60 * 1.3
    const base = { service: 101, link: "https://t.me/mychannel", quantity: 1000, key: key() };
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, price: 0.01 })).body.error.code, "price_changed");
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, price: 2.08, link: "https://instagram.com/x" })).body.error.code, "bad_link");
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, price: 2.08, link: "javascript:alert(1)" })).body.error.code, "bad_link");
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, price: 0.05, quantity: 5 })).body.error.code, "bad_quantity");
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, service: 202, price: 1 })).body.error.code, "unavailable");
    assertEquals((await call(BUYER, "POST", "/smm/orders", { ...base, service: 102, price: 1 })).body.error.code, "unavailable");
    assertEquals(adds(), 0);
    assertEquals(await balance(), 20);
  });

  let placed = "";
  await t.step("order: paid first, then sent once; a repeat returns the same order", async () => {
    const body = { service: 101, link: "@mychannel", quantity: 1000, price: 2.08, key: key() };
    const r = await call(BUYER, "POST", "/smm/orders", body);
    assertEquals(r.status, 200);
    assertEquals(r.body.order.status, "placed");
    assertEquals(r.body.order.link, "https://t.me/mychannel");
    placed = r.body.order.id;
    assertEquals(await balance(), 17.92);
    assertEquals(adds(), 1);
    const again = await call(BUYER, "POST", "/smm/orders", body);
    assertEquals(again.body.order.id, placed);
    assertEquals(adds(), 1);
    assertEquals(await balance(), 17.92);
  });

  await t.step("10 parallel copies of one request -> one supplier order, one debit", async () => {
    const body = { service: 201, link: "https://www.instagram.com/someone/", quantity: 100, price: 0.12, key: key() };
    const rs = await Promise.all(Array.from({ length: 10 }, () => call(BUYER, "POST", "/smm/orders", body)));
    assertEquals(new Set(rs.filter((r) => r.status === 200).map((r) => r.body.order.id)).size, 1);
    assertEquals(adds(), 2);
    assertEquals(await balance(), 17.80);
  });

  await t.step("supplier refusal -> refunded in full", async () => {
    addMode = "no_funds";
    const r = await call(BUYER, "POST", "/smm/orders", { service: 301, link: "https://www.tiktok.com/@me/video/123", quantity: 1000, price: 0.73, key: key() });
    assertEquals(r.body.order.status, "refunded");
    assertEquals(await balance(), 17.80);
    addMode = "ok";
  });

  let lost = "", slow = "";
  await t.step("lost answer / timeout -> review, never resent", async () => {
    addMode = "lost";
    lost = (await call(BUYER, "POST", "/smm/orders", { service: 101, link: "https://t.me/other", quantity: 100, price: 0.21, key: key() })).body.order.id;
    addMode = "slow";
    slow = (await call(BUYER, "POST", "/smm/orders", { service: 101, link: "https://t.me/third", quantity: 100, price: 0.21, key: key() })).body.order.id;
    addMode = "ok";
    assertEquals(await sql(`select string_agg(status, ',' order by created_at) from smm_orders where id in ('${lost}','${slow}')`), "review,review");
    const before = adds();
    await reconcileSmm(100);
    await reconcileSmm(100);
    assertEquals(adds(), before, "no automatic resend");
    assertEquals(Number(await sql(`select round(sum(price_usd),2) from smm_orders where status = 'review'`)), 0.42, "money stays with the order");
  });

  await t.step("admin resolves review: link to the supplier order / refund once", async () => {
    const supplierId = [...orders.values()].find((o) => o.link === "https://t.me/other")!.id;
    assertEquals((await call(ADMIN, "POST", `/admin/smm/orders/${lost}/link`, { supplierOrderId: supplierId })).status, 200);
    assertEquals(await sql(`select status from smm_orders where id = '${lost}'`), "placed");
    const b = await balance();
    const rs = await Promise.all(Array.from({ length: 5 }, () => call(ADMIN, "POST", `/admin/smm/orders/${slow}/refund`, {})));
    assert(rs.some((r) => r.status === 200));
    assertEquals(Math.round((await balance() - b) * 100) / 100, 0.21);
  });

  await t.step("follow: batched status, Completed / Partial / Canceled", async () => {
    const sup = (oid: string) => sql(`select supplier_order_id from smm_orders where id = '${oid}'`).then(Number);
    const ig = await sql(`select id from smm_orders where service_id = 201`);
    orders.get(await sup(placed))!.status = "Completed";
    orders.get(await sup(placed))!.remains = 0;
    const p = orders.get(await sup(ig))!; p.status = "Partial"; p.remains = 25;
    const c = orders.get(await sup(lost))!; c.status = "Canceled";
    await sql("update smm_orders set checked_at = null");
    const b = await balance();
    const r = await reconcileSmm(100);
    assertEquals((r.follow as { checked: number }).checked, 3);
    const st = calls.filter((x) => x.action === "status").at(-1)!;
    assertEquals(st.params.orders.split(",").length, 3, "one batched status call");
    assertEquals(await sql(`select status from smm_orders where id = '${placed}'`), "completed");
    assertEquals(await sql(`select status||':'||refunded_usd from smm_orders where id = '${ig}'`), "partial:0.03"); // 0.12 * 25/100
    assertEquals(await sql(`select status||':'||refunded_usd from smm_orders where id = '${lost}'`), "canceled:0.21");
    assertEquals(Math.round((await balance() - b) * 100) / 100, 0.24);
    await reconcileSmm(100);
    assertEquals(Math.round((await balance() - b) * 100) / 100, 0.24, "no second refund");
  });

  await t.step("buyer history with progress", async () => {
    const r = await call(BUYER, "GET", "/smm/orders");
    assertEquals(r.status, 200);
    const done = r.body.orders.find((o: { id: string }) => o.id === placed);
    assertEquals(done.statusLabel, "Выполнен");
    assertEquals(done.progress.delivered, 1000);
    assertEquals((await call(6, "GET", `/smm/orders/${placed}`)).status, 404);
  });

  await t.step("pricing: per-service markup, fixed retail, never below cost", async () => {
    assertEquals((await call(ADMIN, "PUT", "/admin/smm/services/301", { markup_percent: 100 })).status, 200);
    assertEquals((await call(BUYER, "POST", "/smm/quote", { service: 301, quantity: 1000 })).body.price, 1.12);
    assertEquals((await call(ADMIN, "PUT", "/admin/smm/services/301", { retail_per_1000: 0.5 })).body.error.code, "below_cost");
    assertEquals((await call(ADMIN, "PUT", "/admin/smm/services/301", { retail_per_1000: 0.99 })).status, 200);
    assertEquals((await call(BUYER, "POST", "/smm/quote", { service: 301, quantity: 1000 })).body.price, 0.99);
    // The supplier raises the price above the fixed retail: the service stops selling.
    catalog = catalog.map((s) => (s.service === 301 ? { ...s, rate: "1.20" } : s));
    await call(ADMIN, "POST", "/admin/smm/sync");
    assertEquals((await call(BUYER, "POST", "/smm/quote", { service: 301, quantity: 1000 })).status, 409);
    const a = await call(ADMIN, "GET", "/admin/smm/services?platform=tiktok");
    assertEquals(a.body.services[0].onSale, false);
  });

  await t.step("admin actions: cancel / refill only where supported", async () => {
    assertEquals((await call(ADMIN, "POST", `/admin/smm/orders/${placed}/refill`, {})).status, 200);
    assertEquals(await sql(`select refill_id from smm_orders where id = '${placed}'`), "55");
    assertEquals((await call(ADMIN, "POST", `/admin/smm/orders/${placed}/cancel`, {})).status, 409);
  });

  await t.step("the key is never stored; ledger = balance", async () => {
    assertEquals(await sql(`select count(*) from smm_api_errors where coalesce(message,'') || coalesce(response_body,'') like '%${KEY}%'`), "0");
    assert(Number(await sql("select count(*) from smm_api_errors")) > 0, "errors were logged");
    assertEquals(await sql(`select 20 + sum(amount) = (select balance from users where telegram_id = ${BUYER}) from balance_transactions t join users u on u.id = t.user_id where u.telegram_id = ${BUYER}`), "t");
  });

  await smo.shutdown();
  await restShim.shutdown();
});
