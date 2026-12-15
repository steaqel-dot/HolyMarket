// End-to-end test of the Marketapp rent integration: real Edge Function code,
// real Postgres (via PostgREST), a real signed TON wallet transfer, and local
// stand-ins for the Marketapp API and the tonapi.io blockchain API that follow
// their published documents. The stand-ins exist only in this test; production
// always calls api.marketapp.org and tonapi.io.
//
// The fake chain applies a broadcast message only if the signed BOC really
// contains the payload Marketapp issued, and moves the wallet seqno like the
// wallet contract does.
//
// Run: TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/rent_flow.test.ts

import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { mnemonicNew, mnemonicToPrivateKey, signVerify } from "npm:@ton/crypto@3.3.0";
import { Address, beginCell, Cell, loadMessage, WalletContractV5R1 } from "npm:@ton/ton@15.2.1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const BOT = "123456:TEST_BOT_TOKEN";
const TOKEN = "ma-test-token";
const ADMIN = 1, BUYER = 5, OTHER = 6;
const NANO = 1_000_000_000n;

const words = await mnemonicNew(24);
const key = await mnemonicToPrivateKey(words);
const WALLET = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey });
const WALLET_RAW = WALLET.address.toRawString();

const nft = (n: number) => new Address(0, Buffer.alloc(32, n)).toString({ bounceable: true });
const GIFT_A = nft(1), GIFT_B = nft(2), GIFT_SELLABLE = nft(3), NUMBER = nft(4), USERNAME = nft(5);
const RENT_CONTRACT = new Address(0, Buffer.alloc(32, 9)).toString({ bounceable: true });

// ------------------------------------------------------ fake chain (tonapi)
let seqno = 0;
let walletBalance = 50n * NANO;
let chainMode: "apply" | "drop" | "apply_no_rent" = "apply";
const broadcasts: string[] = [];
type Pending = { nft: string; duration: number; kind: "rent" | "extend"; price: string };
const issued = new Map<string, Pending>(); // payload cell hash -> what it pays for

function cellHashes(c: Cell, out = new Set<string>()): Set<string> {
  out.add(c.hash().toString("hex"));
  for (const r of c.refs) cellHashes(r, out);
  return out;
}

const tonapi = Deno.serve({ port: 54430, onListen() {} }, async (req) => {
  const p = new URL(req.url).pathname;
  if (p === `/v2/accounts/${encodeURIComponent(WALLET_RAW)}` || p === `/v2/accounts/${WALLET_RAW}`) {
    return Response.json({ address: WALLET_RAW, balance: Number(walletBalance), status: seqno ? "active" : "uninit" });
  }
  if (p.startsWith("/v2/wallet/") && p.endsWith("/seqno")) {
    if (seqno === 0) return Response.json({ error: "account not initialized" }, { status: 404 });
    return Response.json({ seqno });
  }
  if (p === "/v2/blockchain/message" && req.method === "POST") {
    const { boc } = await req.json();
    const root = Cell.fromBase64(boc);
    const msg = loadMessage(root.beginParse());
    if (msg.info.type !== "external-in" || !msg.info.dest.equals(WALLET.address)) return Response.json({ error: "bad dest" }, { status: 400 });
    // W5 (v5r1) body: signed part, then the 512-bit Ed25519 signature.
    const bs = msg.body.beginParse();
    const signedBits = bs.loadBits(bs.remainingBits - 512);
    const sig = bs.loadBuffer(64);
    const unsigned = beginCell().storeBits(signedBits);
    for (const r of msg.body.refs) unsigned.storeRef(r);
    if (!signVerify(unsigned.endCell().hash(), sig, key.publicKey)) return Response.json({ error: "bad signature" }, { status: 400 });
    broadcasts.push(boc);
    if (chainMode === "drop") return Response.json({});
    seqno++;
    if (chainMode === "apply") {
      const hashes = cellHashes(root);
      for (const [h, pend] of issued) {
        if (!hashes.has(h)) continue;
        issued.delete(h);
        walletBalance -= BigInt(pend.price) * BigInt(Math.ceil(pend.duration / 86400));
        const cur = rented.get(pend.nft);
        if (pend.kind === "extend" && cur) cur.end_time += pend.duration;
        else rented.set(pend.nft, { end_time: Math.floor(Date.now() / 1000) + pend.duration, price: pend.price });
      }
    }
    return Response.json({});
  }
  if (p === "/v2/nfts/_bulk" && req.method === "POST") {
    const { account_ids } = await req.json();
    return Response.json({ nft_items: (account_ids as string[]).map((a) => ({ address: Address.parse(a).toRawString(), previews: [{ resolution: "500x500", url: `https://img.test/${a.slice(-6)}.png` }] })) });
  }
  return Response.json({ error: "not found" }, { status: 404 });
});

// ------------------------------------------------------- fake Marketapp
const rented = new Map<string, { end_time: number; price: string }>();
const seenAuth: string[] = [];
const prices: Record<string, string> = { [GIFT_A]: "1000000000", [GIFT_B]: "2000000000", [GIFT_SELLABLE]: "500000000", [NUMBER]: "3000000000", [USERNAME]: "1500000000" };
let loginToggles = 0;
const listed = (a: string, name: string, extra: Record<string, unknown> = {}) => ({
  nft_address: a, nft_name: name, owner: "0:owner", attributes: [{ trait_type: "Model", value: "Gold" }, { trait_type: "Backdrop", value: "Black" }],
  min_duration: 86400, max_duration: 30 * 86400, price_per_day: prices[a], discount_per_day: 0, listed_at: 1, is_sellable_during_rent: false,
  agent_address: null, ...extra,
});
function txFor(a: string, duration: number, kind: "rent" | "extend", price: string) {
  const payload = beginCell().storeUint(0x52454e54, 32).storeStringTail(`${kind}:${a}:${duration}:${crypto.randomUUID()}`).endCell();
  issued.set(payload.hash().toString("hex"), { nft: a, duration, kind, price });
  const amount = (BigInt(price) * BigInt(Math.ceil(duration / 86400)) + 50_000_000n).toString();
  return { transaction: { validUntil: Math.floor(Date.now() / 1000) + 300, messages: [{ address: RENT_CONTRACT, amount, payload: payload.toBoc().toString("base64"), stateInit: null }] } };
}
const ma = Deno.serve({ port: 54431, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const p = u.pathname;
  seenAuth.push(req.headers.get("authorization") ?? "");
  if (req.headers.get("authorization") !== TOKEN) return Response.json({ detail: "Authorization header is required", code: "AUTH_01" }, { status: 401 });
  if (p === "/v1/rent/gifts/") return Response.json({ cursor: null, items: [listed(GIFT_A, "Plush Pepe #1"), listed(GIFT_B, "Plush Pepe #2"), listed(GIFT_SELLABLE, "Sellable #3", { is_sellable_during_rent: true })] });
  if (p === "/v1/rent/numbers/") return Response.json({ cursor: null, items: [listed(NUMBER, "+888 0000 0001", { min_duration: 34 * 86400, max_duration: 90 * 86400, attributes: [] })] });
  if (p === "/v1/rent/usernames/") return Response.json({ cursor: null, items: [listed(USERNAME, "@holy", { attributes: [] })] });
  if (p === "/v1/rent/my-rented/") {
    return Response.json({ cursor: null, items: [...rented].map(([a, r]) => ({ nft_address: Address.parse(a).toRawString(), nft_name: "x", duration: 86400, price_per_day: r.price, end_time: r.end_time, extend_duration: 10 * 86400, is_sellable_during_rent: false, agent_address: null })) });
  }
  let m = p.match(/^\/v1\/rent\/([^/]+)\/(pay|extend|login-code|toggle-login-code|tonconnect)\/$/);
  if (m && req.method === "POST") {
    const a = decodeURIComponent(m[1]);
    const b = await req.json().catch(() => ({}));
    if (m[2] === "pay" || m[2] === "extend") {
      if (b.price_per_day !== prices[a]) return Response.json({ detail: "Price per day changed", code: "RENT_PRICE" }, { status: 400 });
      if (m[2] === "pay" && b.sale_during_rent !== false) return Response.json({ detail: "sale_during_rent mismatch" }, { status: 400 });
      if (m[2] === "pay" && rented.has(a)) return Response.json({ detail: "Already rented", code: "RENT_BUSY" }, { status: 400 });
      return Response.json(txFor(a, b.duration, m[2] === "pay" ? "rent" : "extend", b.price_per_day));
    }
    if (m[2] === "toggle-login-code") { loginToggles++; return Response.json({ status: "ok", can_receive: b.can_receive }); }
    if (m[2] === "login-code") return Response.json({ code: "12345" });
    if (m[2] === "tonconnect") return Response.json({ status: "connected" });
  }
  if (p === "/v1/rent/tg/connect/") return Response.json({ status: "waiting", link: "https://t.me/oauth?x=1", telegram: null });
  m = p.match(/^\/v1\/rent\/tg\/([^/]+)\/display\/$/);
  if (m) return Response.json({ status: "ok", slug: "pepe-1", displayed: "U5", message: "ok" }, { status: 200 });
  return Response.json({ detail: "Not Found" }, { status: 404 });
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
Deno.env.set("MARKETAPP_API_TOKEN", TOKEN);
Deno.env.set("MARKETAPP_API_BASE", "http://127.0.0.1:54431");
Deno.env.set("TONAPI_BASE", "http://127.0.0.1:54430");
Deno.env.set("RENT_WALLET_MNEMONIC", words.join(" "));
Deno.env.set("RENT_WALLET_ADDRESS", WALLET.address.toString({ bounceable: false }));

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");

async function call(tgId: number | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (tgId) headers["x-telegram-init-data"] = await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}` }) }, BOT);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const o = await new Deno.Command("psql", { args: ["-h", "/var/tmp/hmpg", "-p", "54329", "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" }).output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}
const balance = async (tg: number) => Number(await sql(`select balance from users where telegram_id = ${tg}`));
/** Lets the next transfer go out at once (the fake chain has no block time). */
const settle = () => sql("update rent_wallet_lock set pending_until = now() - interval '1 second', holder = null, locked_until = 'epoch'");
const ageOrder = (id: string) => sql(`update rent_orders set updated_at = now() - interval '1 minute' where id = '${id}'`);
const unpoll = () => sql("delete from lzt_rate_buckets where bucket like 'rent:poll:%' or bucket like 'rent:quote:%' or bucket like 'rent:order:%'");

Deno.test({ name: "marketapp rent flow", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate rent_api_errors, rent_order_events, rent_orders, rentals, lzt_rate_buckets, balance_transactions, users cascade");
  await sql("delete from lzt_cache where key like 'rent:%'");
  await sql(`insert into lzt_cache(key, payload, expires_at) values ('fx:rates', '{"tonUsd": 5, "rubPerUsd": 80, "fetchedAt": "${new Date().toISOString()}"}', now() + interval '1 hour') on conflict (key) do update set payload = excluded.payload, expires_at = excluded.expires_at`);
  await sql(`update app_settings set value = '{"categories": {"numbers": {"enabled": false}, "usernames": {"enabled": false}, "gifts": {"enabled": false}}, "catalog_ttl_seconds": 60}' where key = 'rent.config'`);
  await sql(`update app_settings set value = '{"numbers": {"markup_percent": 10, "min_markup": 0.5, "max_markup": 100}, "usernames": {"markup_percent": 10, "min_markup": 0.5, "max_markup": 100}, "gifts": {"markup_percent": 10, "min_markup": 0.5, "max_markup": 100}}' where key = 'rent.pricing'`);
  await sql("update rent_wallet_lock set holder = null, locked_until = 'epoch', pending_seqno = null, pending_until = null");
  for (const id of [BUYER, OTHER, ADMIN]) await call(id, "GET", "/me");

  let giftId = "";
  await t.step("disabled category is hidden; admin enables it", async () => {
    assertEquals((await call(BUYER, "GET", "/rent/catalog?category=gifts")).status, 404);
    assertEquals((await call(BUYER, "PUT", "/admin/rent/settings", { config: {} })).status, 403);
    const r = await call(ADMIN, "PUT", "/admin/rent/settings", {
      config: { categories: { gifts: { enabled: true }, numbers: { enabled: true }, usernames: { enabled: true, min_days: 5, max_days: 2 } } },
    });
    assertEquals(r.status, 400, "min > max refused");
    const ok = await call(ADMIN, "PUT", "/admin/rent/settings", { config: { categories: { gifts: { enabled: true }, numbers: { enabled: true }, usernames: { enabled: true } } } });
    assertEquals(ok.status, 200);
    const meta = await call(BUYER, "GET", "/rent/meta");
    assertEquals(meta.body.available, true);
  });

  await t.step("catalog: sellable-during-rent hidden, no NFT addresses, prices with markup", async () => {
    const r = await call(BUYER, "GET", "/rent/catalog?category=gifts");
    assertEquals(r.status, 200);
    assertEquals(r.body.items.length, 2);
    const a = r.body.items.find((i: { name: string }) => i.name === "Plush Pepe #1");
    giftId = a.id;
    assertEquals(a.min_days, 1);
    assertEquals(a.max_days, 30);
    assertEquals(a.per_day_usd, 5.5); // 1 GRAM * $5 + 10%
    assert(a.image.startsWith("https://img.test/"));
    assertEquals(a.cost_per_day_usd, undefined, "buyer does not see the cost");
    const raw = JSON.stringify(r.body);
    for (const addr of [GIFT_A, GIFT_B, Address.parse(GIFT_A).toRawString()]) assert(!raw.includes(addr), "NFT address leaked");
    const adm = await call(ADMIN, "GET", "/rent/catalog?category=gifts&admin=1");
    assertEquals(adm.body.items[0].cost_per_day_usd > 0, true);
    assert(seenAuth.length > 0 && seenAuth.every((h) => h === TOKEN), "token sent without Bearer");
  });

  await t.step("quote: price from the Marketapp transaction", async () => {
    const q = await call(BUYER, "POST", "/rent/quote", { id: giftId, days: 3 });
    assertEquals(q.status, 200);
    // tx = 3 GRAM + 0.05, fee 0.02 -> 3.07 GRAM * $5 = 15.35 + 10% = 16.885 -> 16.89
    assertEquals(q.body.price_usd, 16.89);
    assertEquals((await call(BUYER, "POST", "/rent/quote", { id: giftId, days: 31 })).status, 400);
    assertEquals((await call(BUYER, "POST", "/rent/quote", { id: "0".repeat(20), days: 3 })).status, 410);
  });

  let orderId = "", rentalId = "";
  await t.step("insufficient balance: nothing reserved", async () => {
    const r = await call(BUYER, "POST", "/rent/orders", { id: giftId, days: 3, expected_price: 16.89, idempotency_key: "k-poor-0001" });
    assertEquals(r.status, 402);
    assertEquals(await sql("select count(*) from rent_orders"), "0");
  });

  await t.step("rent: reserve, sign, send, confirm via my-rented", async () => {
    await sql(`update users set balance = 100 where telegram_id in (${BUYER}, ${OTHER})`);
    const body = { id: giftId, days: 3, expected_price: 16.89, idempotency_key: "k-rent-0001" };
    const [r1, r2] = await Promise.all([call(BUYER, "POST", "/rent/orders", body), call(BUYER, "POST", "/rent/orders", body)]);
    assertEquals(r1.status, 200);
    assertEquals(r2.status, 200);
    assertEquals(r1.body.id, r2.body.id, "same idempotency key -> same order");
    orderId = r1.body.id;
    assertEquals(await balance(BUYER), 83.11, "debited once");
    assertEquals(broadcasts.length, 1, "one transfer");
    assertEquals(seqno, 1);
    const o = await call(BUYER, "GET", `/rent/orders/${orderId}`);
    assertEquals(o.body.status, "completed");
    rentalId = o.body.rental_id;
    assert(rentalId);
    assertEquals(await sql(`select count(*) from balance_transactions where reference_id = '${orderId}'`), "1");
    const again = await call(BUYER, "POST", "/rent/orders", body);
    assertEquals(again.body.status, "completed");
    assertEquals(await balance(BUYER), 83.11, "repeat does not charge again");
  });

  await t.step("rented item leaves the catalog; another buyer cannot rent it", async () => {
    await settle();
    const c = await call(OTHER, "GET", "/rent/catalog?category=gifts");
    assert(!c.body.items.some((i: { id: string }) => i.id === giftId));
    const r = await call(OTHER, "POST", "/rent/orders", { id: giftId, days: 1, expected_price: 99, idempotency_key: "k-other-0001" });
    assertEquals(r.status, 409);
    assertEquals(await balance(OTHER), 100);
  });

  await t.step("rentals: owner sees it, others do not", async () => {
    const l = await call(BUYER, "GET", "/rent/rentals");
    assertEquals(l.body.rentals.length, 1);
    assertEquals(l.body.rentals[0].days_left, 3);
    assert(!JSON.stringify(l.body).includes(Address.parse(GIFT_A).toRawString()));
    assertEquals((await call(OTHER, "GET", `/rent/rentals/${rentalId}`)).status, 404);
    assertEquals((await call(OTHER, "POST", `/rent/rentals/${rentalId}/tg/connect`)).status, 404);
  });

  await t.step("gift delivery: Telegram connect and display; TON Connect link validated", async () => {
    const c = await call(BUYER, "POST", `/rent/rentals/${rentalId}/tg/connect`);
    assertEquals(c.body.link, "https://t.me/oauth?x=1");
    const d = await call(BUYER, "POST", `/rent/rentals/${rentalId}/tg/display`);
    assertEquals(d.body.displayed, "U5");
    assertEquals((await call(BUYER, "POST", `/rent/rentals/${rentalId}/tonconnect`, { url: "https://evil.test/" })).status, 400);
    const tc = await call(BUYER, "POST", `/rent/rentals/${rentalId}/tonconnect`, { url: "tc://?v=2&id=abc&r=%7B%7D" });
    assertEquals(tc.status, 200);
    assertEquals((await call(BUYER, "POST", `/rent/rentals/${rentalId}/login-code`)).status, 400, "no login codes for gifts");
  });

  await t.step("extend: priced from /extend, end time moves", async () => {
    await settle();
    const info = await call(BUYER, "POST", `/rent/rentals/${rentalId}/extend/quote`, {});
    assertEquals(info.body.max_days, 10);
    const q = await call(BUYER, "POST", `/rent/rentals/${rentalId}/extend/quote`, { days: 2 });
    assertEquals(q.status, 200);
    const before = await sql(`select extract(epoch from end_time)::bigint from rentals where id = '${rentalId}'`);
    const r = await call(BUYER, "POST", `/rent/rentals/${rentalId}/extend`, { days: 2, expected_price: q.body.price_usd, idempotency_key: "k-ext-00001" });
    assertEquals(r.status, 200);
    await unpoll();
    const o = await call(BUYER, "GET", `/rent/orders/${r.body.id}`);
    assertEquals(o.body.status, "completed");
    const after = await sql(`select extract(epoch from end_time)::bigint, total_days from rentals where id = '${rentalId}'`);
    assertEquals(Number(after.split("|")[0]) - Number(before), 2 * 86400);
    assertEquals(after.split("|")[1], "5");
    assertEquals((await call(BUYER, "POST", `/rent/rentals/${rentalId}/extend/quote`, { days: 11 })).status, 400);
  });

  await t.step("price changed between quote and order: 409, nothing charged", async () => {
    await settle();
    const c = await call(OTHER, "GET", "/rent/catalog?category=gifts");
    const b = c.body.items.find((i: { name: string }) => i.name === "Plush Pepe #2");
    const r = await call(OTHER, "POST", "/rent/orders", { id: b.id, days: 1, expected_price: 1, idempotency_key: "k-chg-00001" });
    assertEquals(r.status, 409);
    assertEquals(r.body.error.code ?? r.body.code, "price_changed");
    assertEquals(await balance(OTHER), 100);
  });

  await t.step("transaction dropped by the network: refunded after validUntil", async () => {
    await settle();
    chainMode = "drop";
    const c = await call(OTHER, "GET", "/rent/catalog?category=gifts");
    const b = c.body.items.find((i: { name: string }) => i.name === "Plush Pepe #2");
    const q = await call(OTHER, "POST", "/rent/quote", { id: b.id, days: 1 });
    const r = await call(OTHER, "POST", "/rent/orders", { id: b.id, days: 1, expected_price: q.body.price_usd, idempotency_key: "k-drop-0001" });
    assertEquals(r.body.status, "sent");
    assertEquals(await balance(OTHER), 100 - q.body.price_usd);
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/rent/orders/${r.body.id}`)).body.status, "sent", "still waiting before validUntil");
    await sql(`update rent_orders set valid_until = now() - interval '2 minutes' where id = '${r.body.id}'`);
    await unpoll();
    const o = await call(OTHER, "GET", `/rent/orders/${r.body.id}`);
    assertEquals(o.body.status, "refunded");
    assertEquals(await balance(OTHER), 100);
    // A second check never refunds twice.
    await ageOrder(r.body.id);
    await call(ADMIN, "POST", `/admin/rent/orders/${r.body.id}/check`);
    assertEquals(await balance(OTHER), 100);
    chainMode = "apply";
  });

  await t.step("applied but not confirmed: review, admin refund once", async () => {
    await settle();
    await sql("update rent_wallet_lock set pending_seqno = null");
    chainMode = "apply_no_rent";
    const c = await call(OTHER, "GET", "/rent/catalog?category=gifts");
    const b = c.body.items.find((i: { name: string }) => i.name === "Plush Pepe #2");
    const q = await call(OTHER, "POST", "/rent/quote", { id: b.id, days: 1 });
    const r = await call(OTHER, "POST", "/rent/orders", { id: b.id, days: 1, expected_price: q.body.price_usd, idempotency_key: "k-rev-00001" });
    assertEquals(r.body.status, "sent");
    await sql(`update rent_orders set valid_until = now() - interval '2 minutes', sent_at = now() - interval '20 minutes' where id = '${r.body.id}'`);
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/rent/orders/${r.body.id}`)).body.status, "review", "seqno moved: never auto-refunded");
    assertEquals(await balance(OTHER), 100 - q.body.price_usd);
    const ref = await call(ADMIN, "POST", `/admin/rent/orders/${r.body.id}/refund`);
    assertEquals(ref.body.status, "refunded");
    await call(ADMIN, "POST", `/admin/rent/orders/${r.body.id}/refund`);
    assertEquals(await balance(OTHER), 100);
    chainMode = "apply";
  });

  await t.step("low wallet balance: refunded before sending, nothing broadcast", async () => {
    await settle();
    const sent = broadcasts.length;
    walletBalance = 1n * NANO;
    const c = await call(OTHER, "GET", "/rent/catalog?category=usernames");
    const u = c.body.items[0];
    const q = await call(OTHER, "POST", "/rent/quote", { id: u.id, days: 2 });
    const r = await call(OTHER, "POST", "/rent/orders", { id: u.id, days: 2, expected_price: q.body.price_usd, idempotency_key: "k-low-00001" });
    assertEquals(r.body.status, "refunded");
    assertEquals(broadcasts.length, sent);
    assertEquals(await balance(OTHER), 100);
    walletBalance = 50n * NANO;
  });

  await t.step("number: 34-day minimum, login code enabled once", async () => {
    await settle();
    const c = await call(BUYER, "GET", "/rent/catalog?category=numbers");
    const n = c.body.items[0];
    assertEquals(n.min_days, 34);
    await sql(`update users set balance = 1000 where telegram_id = ${BUYER}`);
    walletBalance = 500n * NANO; // 34 days * 3 GRAM
    const q = await call(BUYER, "POST", "/rent/quote", { id: n.id, days: 34 });
    const r = await call(BUYER, "POST", "/rent/orders", { id: n.id, days: 34, expected_price: q.body.price_usd, idempotency_key: "k-num-00001" });
    await unpoll();
    const o = await call(BUYER, "GET", `/rent/orders/${r.body.id}`);
    assertEquals(o.body.status, "completed");
    const c1 = await call(BUYER, "POST", `/rent/rentals/${o.body.rental_id}/login-code`);
    assertEquals(c1.body.code, "12345");
    await call(BUYER, "POST", `/rent/rentals/${o.body.rental_id}/login-code`);
    assertEquals(loginToggles, 1);
  });

  await t.step("admin overview: connection, wallet, profit", async () => {
    const r = await call(ADMIN, "GET", "/admin/rent/overview");
    assertEquals(r.body.connection.ok, true);
    assertEquals(r.body.wallet.address, WALLET.address.toString({ bounceable: false, urlSafe: true }));
    assertEquals(r.body.active_rentals, 2);
    const o = await call(ADMIN, "GET", "/admin/rent/orders?status=completed");
    assertEquals(o.body.total, 3);
    assert(o.body.items.every((i: { profit_usd: number }) => i.profit_usd > 0));
  });

  await t.step("cron: reminders and end of rent", async () => {
    await sql(`update rentals set end_time = now() + interval '20 hours' where id = '${rentalId}'`);
    await sql("delete from lzt_rate_buckets where bucket like 'rent:sync'");
    const c = await call(null, "GET", "/health");
    assertEquals(c.status, 200);
    const { reconcileRent } = await import("../functions/api/lib/rent.ts");
    const r1 = await reconcileRent();
    assertEquals(r1.reminded, 2, "3-day and 1-day reminders");
    assertEquals((await reconcileRent()).reminded, 0, "no repeats");
    await sql(`update rentals set end_time = now() - interval '1 minute' where id = '${rentalId}'`);
    const r2 = await reconcileRent();
    assertEquals(r2.ended, 1);
    const l = await call(BUYER, "GET", `/rent/rentals/${rentalId}`);
    assertEquals(l.body.status, "ended");
    assertEquals((await call(BUYER, "POST", `/rent/rentals/${rentalId}/tg/display`)).status, 409);
    assertNotEquals(await sql("select count(*) from rentals where status = 'active'"), "0");
  });

  await ma.shutdown();
  await tonapi.shutdown();
  await restShim.shutdown();
});
