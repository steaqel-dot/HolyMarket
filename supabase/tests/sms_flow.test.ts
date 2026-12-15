// End-to-end test of the SMS4You integration: real Edge Function code, real
// Postgres (via PostgREST), and a local stand-in for the SMS4You HTTP API that
// follows the published OpenAPI document. The stand-in exists only in this
// test; production always calls api.sms4you.org.
//
// Run: TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/sms_flow.test.ts

import { assert, assertEquals } from "jsr:@std/assert@1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const BOT = "123456:TEST_BOT_TOKEN";
const TOKEN = "s4y-test-token";
const WHSEC = "whsec_test_secret";
const ADMIN = 1, BUYER = 5;

// ---------------------------------------------- fake SMS4You server
type Act = { id: string; status: string; service: number; country: number; cost: string; created_at: string; messages: unknown[] };
const acts = new Map<string, Act>();
const seenAuth: string[] = [];
let createMode: "ok" | "no_numbers" | "timeout_created" = "ok";
let price = "0.0500";
const actJson = (a: Act) => ({
  id: a.id, status: a.status, phone_number: "+4915100000", service: { id: a.service, name: "Telegram", ident: "tg" },
  country: { id: a.country, name: "Germany", phone_code: "49" }, verification_type: "sms", cost: a.cost, currency: "USD",
  can_retry_sms: a.status === "received", expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
  cancel_available_at: new Date(Date.now() + 120_000).toISOString(), created_at: a.created_at,
});
const s4y = Deno.serve({ port: 54420, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const p = u.pathname.replace(/^\/api\/v1/, "");
  seenAuth.push(req.headers.get("authorization") ?? "");
  if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ message: "Unauthenticated." }, { status: 401 });
  if (u.searchParams.has("api_token")) return Response.json({ message: "token in url" }, { status: 400 });
  if (p === "/me") {
    return Response.json({ data: { name: "shop", email: null, email_verified: true, balance: "3.2100", currency: "USD", discount_percent: 0,
      purchase_limits: { sms: { max_active: 20, active: 0, blocked: false }, email: { max_active: 5, active: 0, blocked: false } },
      can_choose_operator: "no", can_choose_provider: "no", can_rent: "no" } });
  }
  if (p === "/countries") return Response.json({ data: [{ id: 20, name: "Germany", slug: "germany", iso_2: "DE", phone_code: "49" }, { id: 21, name: "France", slug: "france", iso_2: "FR", phone_code: "33" }], links: {}, meta: { current_page: 1, last_page: 1 } });
  if (p === "/services") return Response.json({ data: [{ id: 10, name: "Telegram", slug: "telegram", ident: "tg" }, { id: 11, name: "Discord", slug: "discord", ident: "ds" }], links: {}, meta: { current_page: 1, last_page: 1 } });
  if (p === "/prices") {
    return Response.json({ data: [
      { country: { id: "20", name: "Germany", phone_code: "49" }, total_count: "15", prices: [{ price, count: 10 }, { price: "0.0800", count: 5 }] },
      { country: { id: "21", name: "France", phone_code: "33" }, total_count: "0", prices: [{ price: "0.0300", count: 0 }] },
    ], meta: { verification_type: "sms", available_verification_types: ["sms"] } });
  }
  if (p === "/activations" && req.method === "GET") {
    return Response.json({ data: [...acts.values()].reverse().map(actJson), links: {}, meta: {} });
  }
  if (p === "/activations" && req.method === "POST") {
    const b = await req.json();
    if (b.price !== price) return Response.json({ error: { code: "price_changed", message: "price", details: null } }, { status: 422 });
    if (createMode === "no_numbers") return Response.json({ error: { code: "no_numbers", message: "No numbers available", details: null } }, { status: 422 });
    const a: Act = { id: crypto.randomUUID(), status: "waiting", service: b.service_id, country: b.country_id, cost: b.price, created_at: new Date().toISOString(), messages: [] };
    acts.set(a.id, a);
    if (createMode === "timeout_created") return new Response("upstream boom", { status: 502 });
    return Response.json({ data: actJson(a) }, { status: 201 });
  }
  const m = p.match(/^\/activations\/([0-9a-f-]{36})(?:\/(messages|cancel|complete|retry-sms))?$/);
  const a = m ? acts.get(m[1]) : undefined;
  if (!a) return Response.json({ message: "not found" }, { status: 404 });
  if (!m![2]) return Response.json({ data: actJson(a) });
  if (m![2] === "messages") return Response.json({ data: a.messages });
  if (m![2] === "cancel") {
    if (a.status === "waiting" && Date.now() - new Date(a.created_at).getTime() < 500) {
      return Response.json({ error: { code: "cancel_too_early", message: "You cannot cancel an activation within the first 2 minutes.", details: null } }, { status: 422 });
    }
    a.status = "cancelled";
  }
  if (m![2] === "complete") a.status = "completed";
  if (m![2] === "retry-sms") a.status = "retrying_sms";
  return Response.json({ data: actJson(a) });
});

// ------------------------------------------- PostgREST shim + env
const restShim = Deno.serve({ port: 54323, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const headers = new Headers(req.headers);
  headers.delete("host");
  const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, "") + u.search, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined });
  return new Response(r.body, { status: r.status, headers: r.headers });
});
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54323");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_JWT);
Deno.env.set("TELEGRAM_BOT_TOKEN", BOT);
Deno.env.set("ADMIN_TELEGRAM_IDS", String(ADMIN));
Deno.env.set("SMS4YOU_API_TOKEN", TOKEN);
Deno.env.set("SMS4YOU_WEBHOOK_SECRET", WHSEC);
Deno.env.set("SMS4YOU_API_BASE", "http://127.0.0.1:54420/api/v1");

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");

async function call(tgId: number | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (tgId) headers["x-telegram-init-data"] = await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}` }) }, BOT);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function hmac(body: string, secret = WHSEC) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body)));
  return "sha256=" + Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function hook(type: string, data: unknown, opts: { delivery?: string; secret?: string; sig?: string } = {}) {
  const delivery = opts.delivery ?? crypto.randomUUID();
  const body = JSON.stringify({ id: delivery, type, occurred_at: new Date().toISOString(), data });
  const res = await handle(new Request("http://fn/api/webhooks/sms4you", {
    method: "POST", body,
    headers: { "content-type": "application/json", "x-sms4you-signature": opts.sig ?? await hmac(body, opts.secret), "x-sms4you-event": type, "x-sms4you-delivery": delivery, "x-sms4you-timestamp": String(Math.floor(Date.now() / 1000)) },
  }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const o = await new Deno.Command("psql", { args: ["-h", "/var/tmp/hmpg", "-p", "54329", "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" }).output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}

Deno.test({ name: "sms4you flow", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate sms_webhook_deliveries, sms_messages, sms_order_events, sms_orders, sms_api_errors, sms_services, sms_countries, lzt_rate_buckets, balance_transactions, users cascade");
  await sql(`update app_settings set value = '{"sales_enabled": false}' where key = 'sms.config'`);
  await sql(`insert into app_settings(key, value) values ('sms.pricing', '{"markup_percent":30,"min_markup":0.05,"max_markup":5}') on conflict (key) do update set value = excluded.value`);
  await call(BUYER, "GET", "/me");
  await sql(`update users set balance = 10 where telegram_id = ${BUYER}`);

  await t.step("admin only", async () => {
    assertEquals((await call(BUYER, "GET", "/admin/sms/overview")).status, 403);
    assertEquals((await call(null, "GET", "/admin/sms/overview")).status, 401);
  });

  await t.step("overview: balance, limits, webhook URL, sales off", async () => {
    const r = await call(ADMIN, "GET", "/admin/sms/overview");
    assertEquals(r.status, 200);
    assertEquals(r.body.account.balance, 3.21);
    assertEquals(r.body.salesEnabled, false);
    assert(r.body.webhookUrl.endsWith("/functions/v1/api/webhooks/sms4you"));
    assert(seenAuth.every((h) => h === `Bearer ${TOKEN}`), "token sent as Bearer header");
    const d = await call(ADMIN, "POST", "/admin/sms/diagnose");
    assertEquals(d.body.ok, true);
  });

  await t.step("catalog sync keeps disabled flags; prices with markup", async () => {
    assertEquals((await call(ADMIN, "POST", "/admin/sms/catalog/sync")).body, { countries: 2, services: 2 });
    assertEquals((await call(ADMIN, "PUT", "/admin/sms/countries/21", { disabled: true })).status, 200);
    await call(ADMIN, "POST", "/admin/sms/catalog/sync");
    assertEquals(await sql("select disabled from sms_countries where country_id = 21"), "t");
    const s = await call(ADMIN, "GET", "/admin/sms/services?q=tele");
    assertEquals(s.body.services.length, 1);
    const p = await call(ADMIN, "GET", "/admin/sms/prices?service=10");
    const de = p.body.rows.find((r: { countryId: number }) => r.countryId === 20);
    assertEquals(de.cost, 0.05);
    assertEquals(de.price, 0.1); // $0.05 + max(30 %, $0.05)
    const fr = p.body.rows.find((r: { countryId: number }) => r.countryId === 21);
    assertEquals(fr.cost, null); // no stock
    assertEquals(fr.disabled, true);
  });

  let orderId = "", actId = "";
  await t.step("test order: live price check, no buyer charge, idempotent", async () => {
    const before = await sql("select sum(balance) from users");
    const stale = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 0.04, idempotencyKey: "k-stale-0001" });
    assertEquals(stale.body.error.code, "price_changed");
    const disabled = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 21, expectedCost: 1, idempotencyKey: "k-off-00001" });
    assertEquals(disabled.status, 409);
    const body = { serviceId: 10, countryId: 20, expectedCost: 0.05, idempotencyKey: "k-test-00001" };
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call(ADMIN, "POST", "/admin/sms/orders", body)));
    const ids = new Set(rs.map((r) => r.body.orderId));
    assertEquals(ids.size, 1);
    orderId = [...ids][0];
    assertEquals(acts.size, 1, "one activation bought");
    actId = [...acts.keys()][0];
    const o = await call(ADMIN, "GET", `/admin/sms/orders/${orderId}`);
    assertEquals(o.body.order.status, "waiting");
    assertEquals(o.body.order.mode, "test");
    assertEquals(o.body.order.charged, false);
    assertEquals(o.body.order.phone_number, "+4915100000");
    assertEquals(await sql("select sum(balance) from users"), before);
    assertEquals(await sql("select count(*) from balance_transactions"), "0");
  });

  await t.step("webhook: signature checked, SMS stored once, duplicates ignored", async () => {
    const data = { activation: { id: actId, service: "telegram", country: "Germany", phone_number: "+4915100000", status: "Received" },
      sms: { id: "S-7K2M9QXA", code: "12345", text: "Your code is 12345", sender: "Telegram", received_at: new Date().toISOString() } };
    assertEquals((await hook("activation.sms.received", data, { secret: "whsec_wrong" })).status, 401);
    assertEquals((await hook("activation.sms.received", data, { sig: "sha256=00" })).status, 401);
    assertEquals(await sql("select count(*) from sms_messages"), "0");
    const rs = await Promise.all([1, 2, 3].map(() => hook("activation.sms.received", data, { delivery: "dlv-1" })));
    assert(rs.every((r) => r.status === 200));
    const again = await hook("activation.sms.received", data, { delivery: "dlv-2" }); // new delivery, same SMS
    assertEquals(again.status, 200);
    assertEquals(await sql("select count(*) from sms_messages"), "1");
    assertEquals(await sql(`select status from sms_orders where id = '${orderId}'`), "received");
    assertEquals(await sql("select code from sms_messages"), "12345");
    const probe = await hook("webhook.probe", {});
    assertEquals(probe.status, 200);
    const unknown = await hook("activation.status.changed", { activation: { id: crypto.randomUUID(), status: "Cancelled" } });
    assertEquals(unknown.body.ignored, "unknown_activation");
  });

  await t.step("retry-sms and complete", async () => {
    const r = await call(ADMIN, "POST", `/admin/sms/orders/${orderId}/retry-sms`);
    assertEquals(r.body.order.status, "retrying_sms");
    const c = await call(ADMIN, "POST", `/admin/sms/orders/${orderId}/complete`);
    assertEquals(c.body.order.status, "completed");
    // a late status webhook cannot reopen a finished order
    await hook("activation.status.changed", { activation: { id: actId, status: "Cancelled" } });
    assertEquals(await sql(`select status from sms_orders where id = '${orderId}'`), "completed");
  });

  await t.step("cancel: too early is reported, later cancels", async () => {
    const r = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 0.05, idempotencyKey: "k-test-00002" });
    const early = await call(ADMIN, "POST", `/admin/sms/orders/${r.body.orderId}/cancel`);
    assertEquals(early.body.error.code, "cancel_too_early");
    await new Promise((x) => setTimeout(x, 600));
    const ok = await call(ADMIN, "POST", `/admin/sms/orders/${r.body.orderId}/cancel`);
    assertEquals(ok.body.order.status, "cancelled");
  });

  await t.step("supplier refusal -> failed; lost response -> recovered, not bought twice", async () => {
    createMode = "no_numbers";
    const f = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 0.05, idempotencyKey: "k-test-00003" });
    assertEquals(f.body.status, "failed");
    createMode = "timeout_created";
    const n = acts.size;
    const t1 = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 0.05, idempotencyKey: "k-test-00004" });
    assertEquals(t1.body.status, "creating");
    createMode = "ok";
    const again = await call(ADMIN, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 0.05, idempotencyKey: "k-test-00004" });
    assertEquals(again.body.orderId, t1.body.orderId);
    assertEquals(acts.size, n + 1, "repeat did not buy again");
    const rec = await call(ADMIN, "POST", `/admin/sms/orders/${t1.body.orderId}/refresh`);
    assertEquals(rec.body.order.status, "waiting");
    assertEquals(rec.body.order.activation_id, [...acts.keys()][n]);
  });

  await t.step("no buyer route; buyers never charged; markup settings", async () => {
    assertEquals((await call(BUYER, "POST", "/admin/sms/orders", { serviceId: 10, countryId: 20, expectedCost: 1, idempotencyKey: "k-buyer-0001" })).status, 403);
    assertEquals(await sql(`select balance from users where telegram_id = ${BUYER}`), "10.00");
    assertEquals(await sql("select count(*) from sms_orders where mode = 'retail'"), "0");
    assertEquals((await call(ADMIN, "PUT", "/admin/sms/settings", { pricing: { markup_percent: 10, min_markup: 1, max_markup: 0.5 } })).status, 400);
    const s = await call(ADMIN, "PUT", "/admin/sms/settings", { pricing: { markup_percent: 50, min_markup: 0.02, max_markup: 3 } });
    assertEquals(s.body.pricing.markup_percent, 50);
    assertEquals(s.body.salesEnabled, false);
  });

  await t.step("errors logged without the token", async () => {
    const e = await call(ADMIN, "GET", "/admin/sms/errors");
    assert(e.body.errors.some((x: { error_code: string }) => x.error_code === "no_numbers"));
    assert(!e.body.errors.some((x: { error_code: string }) => x.error_code === "cancel_too_early"), "expected refusals are not logged");
    assert(!(await sql("select coalesce(string_agg(response_body, ''), '') from sms_api_errors")).includes(TOKEN));
  });

  await s4y.shutdown();
  await restShim.shutdown();
});
