// End-to-end test of Telegram Stars / Premium via Fragment: real Edge Function
// code, real Postgres (via PostgREST), a real signed wallet transfer, and local
// stand-ins for fragment.com's web API (the calls the site itself makes, as in
// Stars-bot) and for tonapi.io. The stand-ins exist only in this test.
//
// The fake chain applies a broadcast only if the signed BOC contains the payload
// Fragment issued, moves the wallet seqno, and records the wallet transaction
// with its outgoing message, which is what the server looks for.
//
// Run: TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/fragment_flow.test.ts

import { assert, assertEquals } from "jsr:@std/assert@1";
import { mnemonicNew, mnemonicToPrivateKey, signVerify } from "npm:@ton/crypto@3.3.0";
import { Address, beginCell, Cell, loadMessage, WalletContractV5R1 } from "npm:@ton/ton@15.2.1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const BOT = "123456:TEST_BOT_TOKEN";
const ADMIN = 1, BUYER = 5, OTHER = 6;
const NANO = 1_000_000_000n;
const USDT = 1_000_000n;

const words = await mnemonicNew(24);
const key = await mnemonicToPrivateKey(words);
const WALLET = WalletContractV5R1.create({ workchain: 0, publicKey: key.publicKey });
const WALLET_RAW = WALLET.address.toRawString();
const OUR_JW = new Address(0, Buffer.alloc(32, 7));            // shop's USD₮ jetton wallet
const FRAGMENT_OWNER = new Address(0, Buffer.alloc(32, 8));    // Fragment's wallet
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";

// ------------------------------------------------------ fake chain (tonapi)
let seqno = 0;
let gram = 10n * NANO;
let usdt = 100n * USDT;
let chainMode: "apply" | "drop" | "fail_jetton" = "apply";
const broadcasts: string[] = [];
type Issued = { kind: "ton" | "usdt"; units: bigint; dest: string; amount: string };
const issued = new Map<string, Issued>();
const chainTxs: { hash: string; utime: number; success: boolean; aborted: boolean; in_msg: { msg_type: string }; out_msgs: { destination: { address: string }; value: string }[] }[] = [];
const traces = new Map<string, unknown>();

function cellHashes(c: Cell, out = new Set<string>()): Set<string> {
  out.add(c.hash().toString("hex"));
  for (const r of c.refs) cellHashes(r, out);
  return out;
}
const tx = (hash: string, ok = true) => ({ transaction: { hash, success: ok, aborted: !ok } });

const tonapi = Deno.serve({ port: 54450, onListen() {} }, async (req) => {
  const p = decodeURIComponent(new URL(req.url).pathname);
  if (p === `/v2/accounts/${WALLET_RAW}`) return Response.json({ address: WALLET_RAW, balance: Number(gram), status: seqno ? "active" : "uninit" });
  if (p === `/v2/accounts/${WALLET_RAW}/jettons/${USDT_MASTER}`) {
    return Response.json({ balance: usdt.toString(), wallet_address: { address: OUR_JW.toRawString() } });
  }
  if (p === `/v2/wallet/${WALLET_RAW}/seqno`) {
    if (seqno === 0) return Response.json({ error: "account not initialized" }, { status: 404 });
    return Response.json({ seqno });
  }
  if (p === `/v2/blockchain/accounts/${WALLET_RAW}/transactions`) return Response.json({ transactions: [...chainTxs].reverse() });
  if (p.startsWith("/v2/traces/")) {
    const t = traces.get(p.slice("/v2/traces/".length));
    return t ? Response.json(t) : Response.json({ error: "not found" }, { status: 404 });
  }
  if (p === "/v2/blockchain/message" && req.method === "POST") {
    const { boc } = await req.json();
    const root = Cell.fromBase64(boc);
    const msg = loadMessage(root.beginParse());
    if (msg.info.type !== "external-in" || !msg.info.dest.equals(WALLET.address)) return Response.json({ error: "bad dest" }, { status: 400 });
    const bs = msg.body.beginParse();
    const signedBits = bs.loadBits(bs.remainingBits - 512);
    const sig = bs.loadBuffer(64);
    const unsigned = beginCell().storeBits(signedBits);
    for (const r of msg.body.refs) unsigned.storeRef(r);
    if (!signVerify(unsigned.endCell().hash(), sig, key.publicKey)) return Response.json({ error: "bad signature" }, { status: 400 });
    broadcasts.push(boc);
    if (chainMode === "drop") return Response.json({});
    seqno++;
    const hashes = cellHashes(root);
    for (const [h, it] of issued) {
      if (!hashes.has(h)) continue;
      issued.delete(h);
      const hash = crypto.randomUUID().replaceAll("-", "").padEnd(64, "0");
      chainTxs.push({ hash, utime: Math.floor(Date.now() / 1000), success: true, aborted: false, in_msg: { msg_type: "ext_in_msg" }, out_msgs: [{ destination: { address: Address.parse(it.dest).toRawString() }, value: it.amount }] });
      gram -= BigInt(it.amount);
      if (it.kind === "usdt") {
        const ok = chainMode !== "fail_jetton";
        if (ok) usdt -= it.units;
        traces.set(hash, { ...tx(hash), children: [{ ...tx("b".repeat(64), ok), children: ok ? [{ ...tx("c".repeat(64)) }] : [] }] });
      }
    }
    return Response.json({});
  }
  return Response.json({ error: "not found" }, { status: 404 });
});

// ------------------------------------------------------ fake fragment.com
let priceFactor = 1;
let kyc = false;
let reqN = 0;
const confirms: Record<string, string>[] = [];
const accountsSeen: string[] = [];
const reqs = new Map<string, { kind: "stars" | "premium"; qty: number; method: string; amount: string }>();
const page = (logged: boolean) => `<html><script>ajInit({"version":1,"apiUrl":"\\/api?hash=0a1b2c3d","logged_in":${logged}});</script></html>`;
const logged = (req: Request) => (req.headers.get("cookie") ?? "").includes("stel_token=good");

const fragment = Deno.serve({ port: 54451, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  if (req.method === "GET" && (u.pathname === "/stars/buy" || u.pathname === "/premium/gift")) {
    return new Response(page(logged(req)), { headers: { "content-type": "text/html" } });
  }
  if (req.method !== "POST" || u.pathname !== "/api" || u.searchParams.get("hash") !== "0a1b2c3d") return new Response("no", { status: 404 });
  if (!logged(req)) return Response.json({ error: "Access denied" });
  const f = new URLSearchParams(await req.text());
  const m = f.get("method");
  if (m === "updateStarsBuyState" || m === "updatePremiumState") return Response.json({ ok: true });
  if (m === "searchStarsRecipient" || m === "searchPremiumGiftRecipient") {
    const q = f.get("query") ?? "";
    if (q === "@ghost_user") return Response.json({ error: "No Telegram users found." });
    if (m === "searchPremiumGiftRecipient" && q === "@has_premium") return Response.json({ error: "This account is already subscribed to Telegram Premium." });
    return Response.json({ ok: true, found: { recipient: "REC_" + q.slice(1), name: "Name " + q.slice(1) } });
  }
  if (m === "initBuyStarsRequest" || m === "initGiftPremiumRequest") {
    const stars = m === "initBuyStarsRequest";
    const qty = Number(stars ? f.get("quantity") : f.get("months"));
    const method = f.get("payment_method") ?? "ton";
    const usd = (stars ? qty * 0.015 : { 3: 11.99, 6: 15.99, 12: 28.99 }[qty]!) * priceFactor;
    const amount = method === "usdt_ton" ? usd.toFixed(2) : (usd / 5).toFixed(4); // 1 GRAM = $5
    const id = `req${++reqN}`;
    reqs.set(id, { kind: stars ? "stars" : "premium", qty, method, amount });
    return Response.json({ req_id: id, amount, myself: false });
  }
  if (m === "getBuyStarsLink" || m === "getGiftPremiumLink") {
    const acc = JSON.parse(f.get("account") ?? "{}");
    accountsSeen.push(acc.address);
    if (kyc) return Response.json({ ok: true, need_verify: true });
    const r = reqs.get(f.get("id") ?? "");
    if (!r) return Response.json({ error: "Request not found" });
    let msg: { address: string; amount: string; payload: string };
    if (r.method === "usdt_ton") {
      const units = BigInt(Math.round(Number(r.amount) * 1e6));
      const payload = beginCell().storeUint(0x0f8a7ea5, 32).storeUint(0, 64).storeCoins(units).storeAddress(FRAGMENT_OWNER)
        .storeAddress(WALLET.address).storeBit(false).storeCoins(1n).storeBit(false).endCell();
      msg = { address: OUR_JW.toString(), amount: "50000000", payload: payload.toBoc().toString("base64") };
      issued.set(payload.hash().toString("hex"), { kind: "usdt", units, dest: msg.address, amount: msg.amount });
    } else {
      // A short body may be inlined into the wallet message; the referenced cell keeps its hash.
      const marker = beginCell().storeStringTail(`Telegram Stars ${f.get("id")} ${crypto.randomUUID()}`).endCell();
      const payload = beginCell().storeUint(0, 32).storeRef(marker).endCell();
      const nano = BigInt(Math.round(Number(r.amount) * 1e9)).toString();
      msg = { address: FRAGMENT_OWNER.toString(), amount: nano, payload: payload.toBoc().toString("base64") };
      issued.set(marker.hash().toString("hex"), { kind: "ton", units: BigInt(nano), dest: msg.address, amount: msg.amount });
    }
    return Response.json({
      ok: true, confirm_method: "confirmReq", confirm_params: { id: f.get("id") },
      transaction: { validUntil: Math.floor(Date.now() / 1000) + 600, from: WALLET_RAW, messages: [msg] },
    });
  }
  if (m === "confirmReq") { confirms.push(Object.fromEntries(f)); return Response.json({ ok: true }); }
  return Response.json({ error: "Unknown method" });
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
Deno.env.set("TONAPI_BASE", "http://127.0.0.1:54450");
Deno.env.set("FRAGMENT_BASE", "http://127.0.0.1:54451");
Deno.env.set("CREDENTIALS_KEY", btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
Deno.env.set("RENT_WALLET_MNEMONIC", words.join(" "));
Deno.env.set("RENT_WALLET_ADDRESS", WALLET.address.toString({ bounceable: false }));

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");

async function call(tgId: number | null, method: string, path: string, body?: unknown, username?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (tgId) headers["x-telegram-init-data"] = await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}`, username }) }, BOT);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const o = await new Deno.Command("psql", { args: ["-h", "/var/tmp/hmpg", "-p", "54329", "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" }).output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}
const balance = async (tg: number) => Number(await sql(`select balance from users where telegram_id = ${tg}`));
const freeWallet = () => sql("update rent_wallet_lock set pending_until = now() - interval '1 second', holder = null, locked_until = 'epoch'");
const unpoll = () => sql("delete from lzt_rate_buckets where bucket like 'frag:%'");
const status = async (id: string) => await sql(`select status from fragment_orders where id = '${id}'`);
let keyN = 0;
const order = (tg: number, body: Record<string, unknown>) => call(tg, "POST", "/fragment/orders", { idempotency_key: `test-key-${++keyN}-${Date.now()}`, ...body });

const CFG = {
  auto: "off", pay: "usdt", max_slippage_percent: 5, kzt_per_usd: 500,
  stars: { enabled: true, min: 50, max: 10000, presets: [50, 100, 500], cost_per_star_usd: 0.015, markup_percent: 15, daily_limit: 100000 },
  premium: { enabled: true, markup_percent: 15, daily_limit: 20, periods: { "3": { enabled: true, cost_usd: 11.99 }, "6": { enabled: true, cost_usd: 15.99 }, "12": { enabled: false, cost_usd: 28.99 } } },
};
const setCfg = (patch: Record<string, unknown>) => call(ADMIN, "PUT", "/admin/fragment/settings", { config: { ...CFG, ...patch } });

Deno.test({ name: "fragment stars and premium", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate fragment_api_errors, fragment_order_events, fragment_orders, lzt_rate_buckets, balance_transactions, users cascade");
  await sql("delete from app_settings where key in ('fragment.session','fragment.login','fragment.status')");
  await sql(`update app_settings set value = '{"auto":"off","stars":{"enabled":false},"premium":{"enabled":false}}' where key = 'fragment.config'`);
  await sql(`insert into lzt_cache(key, payload, expires_at) values ('fx:rates', '{"tonUsd": 5, "rubPerUsd": 80, "kztPerUsd": 480, "fetchedAt": "${new Date().toISOString()}"}', now() + interval '1 hour') on conflict (key) do update set payload = excluded.payload, expires_at = excluded.expires_at`);
  await sql("update rent_wallet_lock set holder = null, locked_until = 'epoch', pending_seqno = null, pending_until = null");
  for (const id of [BUYER, OTHER, ADMIN]) await call(id, "GET", "/me");
  await call(BUYER, "GET", "/me", undefined, "buyer_five");

  await t.step("disabled: hidden and refused; admin settings validated", async () => {
    assertEquals((await call(BUYER, "GET", "/fragment/meta")).body.available, false);
    assertEquals((await order(BUYER, { kind: "stars", recipient: "friend_one", quantity: 100 })).status, 403);
    assertEquals((await call(BUYER, "PUT", "/admin/fragment/settings", { config: CFG })).status, 403);
    assertEquals((await setCfg({ stars: { ...CFG.stars, min: 10 } })).status, 400, "min below 50 refused");
    assertEquals((await setCfg({ stars: { ...CFG.stars, presets: [20000] } })).status, 400, "preset above max refused");
    assertEquals((await setCfg({})).status, 200);
  });

  await t.step("meta: prices with markup, KZT, own username, no costs", async () => {
    const r = await call(BUYER, "GET", "/fragment/meta", undefined, "buyer_five");
    assertEquals(r.body.available, true);
    assertEquals(r.body.own_username, "buyer_five");
    assertEquals(r.body.kzt_per_usd, 500, "admin rate wins over tonapi");
    assertEquals(r.body.stars.prices, [{ quantity: 50, price_usd: 0.87 }, { quantity: 100, price_usd: 1.73 }, { quantity: 500, price_usd: 8.63 }]);
    assertEquals(r.body.premium.periods, [{ months: 3, price_usd: 13.79 }, { months: 6, price_usd: 18.39 }]);
    assert(!JSON.stringify(r.body).includes("cost"), "buyer does not see the cost");
    const q = await call(BUYER, "POST", "/fragment/quote", { kind: "stars", quantity: 1000 });
    assertEquals(q.body, { price_usd: 17.25, kzt: 8625, kzt_per_usd: 500 });
    assertEquals((await call(BUYER, "POST", "/fragment/quote", { kind: "stars", quantity: 49 })).status, 400);
    assertEquals((await call(BUYER, "POST", "/fragment/quote", { kind: "premium", quantity: 12 })).status, 400, "12 months off");
  });

  await t.step("bad input and insufficient balance: nothing reserved", async () => {
    assertEquals((await order(BUYER, { kind: "stars", recipient: "a b", quantity: 100 })).status, 400);
    assertEquals((await order(BUYER, { kind: "stars", recipient: "friend_one", quantity: 100, expected_price: 1 })).status, 409);
    assertEquals((await order(BUYER, { kind: "stars", recipient: "friend_one", quantity: 100 })).status, 402);
    assertEquals(await sql("select count(*) from fragment_orders"), "0");
  });

  let manualId = "";
  await t.step("auto off: reserved, waits for the admin, admin completes", async () => {
    await sql(`update users set balance = 100 where telegram_id in (${BUYER}, ${OTHER})`);
    const r = await order(BUYER, { kind: "stars", recipient: "@friend_one", quantity: 100, expected_price: 1.73 });
    assertEquals(r.status, 200);
    manualId = r.body.order.id;
    assertEquals(r.body.order.status, "manual");
    assertEquals(r.body.order.kzt, 865);
    assertEquals(await balance(BUYER), 98.27);
    assertEquals(broadcasts.length, 0, "nothing paid automatically");
    assertEquals((await call(OTHER, "GET", `/fragment/orders/${manualId}`)).status, 404, "other buyers cannot see it");
    const c = await call(ADMIN, "POST", `/admin/fragment/orders/${manualId}/complete`, { note: "куплено вручную" });
    assertEquals(c.body.status, "completed");
    assertEquals((await call(ADMIN, "POST", `/admin/fragment/orders/${manualId}/refund`)).status, 409, "completed is never refunded");
    assertEquals(await balance(BUYER), 98.27);
  });

  await t.step("auto on without a Fragment login: manual, then admin retries after login", async () => {
    await setCfg({ auto: "auto" });
    const r = await order(BUYER, { kind: "stars", recipient: "friend_one", quantity: 50 });
    assertEquals(r.body.order.status, "manual");
    assertEquals(await sql(`select error_code from fragment_orders where id = '${r.body.order.id}'`), "session");
    const ov = await call(ADMIN, "GET", "/admin/fragment/overview");
    assertEquals(ov.body.fragment.logged, false);
    assertEquals(ov.body.wallet.usdt, 100);
    Deno.env.set("FRAGMENT_COOKIES", "stel_ssid=s1; stel_token=good; stel_ton_token=t1");
    assertEquals((await call(ADMIN, "POST", "/admin/fragment/check")).body.ok, true);
    const rr = await call(ADMIN, "POST", `/admin/fragment/orders/${r.body.order.id}/retry`);
    assertEquals(rr.body.status, "sending");
    await unpoll();
    assertEquals((await call(BUYER, "GET", `/fragment/orders/${r.body.order.id}`)).body.status, "completed");
    await freeWallet();
  });

  let starsId = "";
  await t.step("stars, USD₮: one reservation, one transfer, completed from the chain", async () => {
    const before = await balance(BUYER);
    const body = { kind: "stars", recipient: "friend_one", quantity: 500, expected_price: 8.63, idempotency_key: "stars-double-0001" };
    const sent = broadcasts.length;
    const [a, b] = await Promise.all([call(BUYER, "POST", "/fragment/orders", body), call(BUYER, "POST", "/fragment/orders", body)]);
    assertEquals(a.body.order.id, b.body.order.id, "same key, same order");
    starsId = a.body.order.id;
    assertEquals(await balance(BUYER), Number((before - 8.63).toFixed(2)), "debited once");
    assertEquals(broadcasts.length, sent + 1, "paid once");
    assertEquals(a.body.order.recipient_name, "Name friend_one");
    assert(accountsSeen.every((x) => x === WALLET_RAW), "Fragment saw the shop wallet");
    assert(/^req\d+$/.test(confirms.at(-1)?.id ?? ""), "confirm sent with Fragment's request id");
    assert(confirms.at(-1)?.boc, "signed BOC given to Fragment");
    await unpoll();
    const o = await call(BUYER, "GET", `/fragment/orders/${starsId}`);
    assertEquals(o.body.status, "completed");
    assertEquals(usdt, 100n * USDT - 750_000n - 7_500_000n, "Fragment got 0.75 + 7.50 USD₮");
    assertEquals(await sql(`select count(*) from balance_transactions where reference_id = '${starsId}'`), "1");
    const again = await call(BUYER, "POST", "/fragment/orders", body);
    assertEquals(again.body.created, false);
    assertEquals(await balance(BUYER), Number((before - 8.63).toFixed(2)), "repeat does not charge again");
    const list = await call(BUYER, "GET", "/fragment/orders");
    assert(list.body.items.length >= 3);
    const adm = await call(ADMIN, "GET", "/admin/fragment/orders?status=completed");
    const row = adm.body.items.find((i: { id: string }) => i.id === starsId);
    assertEquals(row.cost_usd, 7.5);
    assertEquals(row.profit_usd, 1.13);
    await freeWallet();
  });

  await t.step("recipient not found: refused before any money moves", async () => {
    const before = await balance(OTHER);
    const r = await order(OTHER, { kind: "stars", recipient: "ghost_user", quantity: 50 });
    assertEquals(r.status, 400);
    assertEquals(r.body.error?.code ?? r.body.code, "recipient_not_found");
    const p = await order(OTHER, { kind: "premium", recipient: "has_premium", quantity: 3 });
    assertEquals(p.status, 400);
    assertEquals(await balance(OTHER), before);
  });

  await t.step("premium, paid in GRAM", async () => {
    await setCfg({ auto: "auto", pay: "ton" });
    const g = gram;
    const r = await order(OTHER, { kind: "premium", recipient: "friend_two", quantity: 6, expected_price: 18.39 });
    assertEquals(r.body.order.status, "sending");
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/fragment/orders/${r.body.order.id}`)).body.status, "completed");
    assertEquals(g - gram, 3_198_000_000n, "15.99 / 5 GRAM");
    await freeWallet();
    await setCfg({ auto: "auto" });
  });

  await t.step("Fragment asks more than the cap: nothing paid, admin refunds once", async () => {
    priceFactor = 1.2;
    const sent = broadcasts.length;
    const before = await balance(OTHER);
    const r = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 100 });
    priceFactor = 1;
    assertEquals(r.body.order.status, "manual");
    assertEquals(await sql(`select error_code from fragment_orders where id = '${r.body.order.id}'`), "price_cap");
    assertEquals(broadcasts.length, sent);
    const [x, y] = await Promise.all([
      call(ADMIN, "POST", `/admin/fragment/orders/${r.body.order.id}/refund`, { note: "дорого" }),
      call(ADMIN, "POST", `/admin/fragment/orders/${r.body.order.id}/refund`, { note: "дорого" }),
    ]);
    assert([x.status, y.status].includes(200));
    assertEquals(await balance(OTHER), before, "refunded exactly once");
    assertEquals(await sql(`select count(*) from balance_transactions where reference_id = '${r.body.order.id}' and kind = 'fragment_refund'`), "1");
  });

  await t.step("wallet short of USD₮: waits for the admin, nothing signed", async () => {
    const keep = usdt;
    usdt = 1n * USDT;
    const sent = broadcasts.length;
    const r = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 500 });
    usdt = keep;
    assertEquals(r.body.order.status, "manual");
    assertEquals(await sql(`select error_code from fragment_orders where id = '${r.body.order.id}'`), "wallet_low");
    assertEquals(broadcasts.length, sent);
    const rr = await call(ADMIN, "POST", `/admin/fragment/orders/${r.body.order.id}/retry`);
    assertEquals(rr.body.status, "sending");
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/fragment/orders/${r.body.order.id}`)).body.status, "completed");
    await freeWallet();
  });

  await t.step("payment never reached the chain: retried, then refunded", async () => {
    chainMode = "drop";
    const before = await balance(OTHER);
    const r = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 50 });
    const id = r.body.order.id;
    assertEquals(r.body.order.status, "sending");
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/fragment/orders/${id}`)).body.status, "sending", "waits until the message expires");
    await sql(`update fragment_orders set tx = jsonb_set(tx, '{valid_until}', to_jsonb(extract(epoch from now())::bigint - 120)) where id = '${id}'`);
    await unpoll();
    await call(OTHER, "GET", `/fragment/orders/${id}`);
    assertEquals(await status(id), "reserved", "nothing paid: back in the queue");
    await sql(`update fragment_orders set attempts = 3 where id = '${id}'`);
    await freeWallet();
    await unpoll();
    await call(OTHER, "GET", `/fragment/orders/${id}`); // processes again: sends, dropped again
    assertEquals(await status(id), "sending");
    await sql(`update fragment_orders set tx = jsonb_set(tx, '{valid_until}', to_jsonb(extract(epoch from now())::bigint - 120)) where id = '${id}'`);
    await unpoll();
    const o = await call(OTHER, "GET", `/fragment/orders/${id}`);
    assertEquals(o.body.status, "refunded");
    assertEquals(await balance(OTHER), before);
    chainMode = "apply";
    await freeWallet();
  });

  await t.step("USD₮ transfer failed on chain: held for review, never auto-completed", async () => {
    chainMode = "fail_jetton";
    const r = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 50 });
    const id = r.body.order.id;
    await unpoll();
    assertEquals((await call(OTHER, "GET", `/fragment/orders/${id}`)).body.status, "review");
    chainMode = "apply";
    const before = await balance(OTHER);
    assertEquals((await call(ADMIN, "POST", `/admin/fragment/orders/${id}/refund`)).body.status, "refunded");
    assertEquals(await balance(OTHER), Number((before + 0.87).toFixed(2)));
    await freeWallet();
  });

  await t.step("KYC required: automatic buying pauses until the admin resumes", async () => {
    kyc = true;
    const a = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 50 });
    assertEquals(await sql(`select error_code from fragment_orders where id = '${a.body.order.id}'`), "kyc");
    const b = await order(OTHER, { kind: "stars", recipient: "friend_one", quantity: 50 });
    assertEquals(await sql(`select error_code from fragment_orders where id = '${b.body.order.id}'`), "paused");
    kyc = false;
    const res = await call(ADMIN, "POST", "/admin/fragment/resume");
    assertEquals(res.body.requeued, 2);
    const { reconcileFragment } = await import("../functions/api/lib/stars.ts");
    await reconcileFragment(10);
    await freeWallet();
    await reconcileFragment(10);
    await freeWallet();
    await reconcileFragment(10);
    assertEquals(await status(a.body.order.id), "completed");
    assertEquals(await status(b.body.order.id), "completed");
  });

  await t.step("Fragment login expired: orders wait, admin sees why", async () => {
    Deno.env.set("FRAGMENT_COOKIES", "stel_ssid=s1; stel_token=stale; stel_ton_token=t1");
    const r = await order(OTHER, { kind: "premium", recipient: "friend_two", quantity: 3 });
    assertEquals(r.body.order.status, "manual");
    assertEquals(await sql(`select error_code from fragment_orders where id = '${r.body.order.id}'`), "session");
    const ov = await call(ADMIN, "GET", "/admin/fragment/overview");
    assertEquals(ov.body.fragment.ok, false);
    const ev = await call(ADMIN, "GET", "/admin/fragment/events");
    assert(ev.body.items.length > 0);
    const er = await call(ADMIN, "GET", "/admin/fragment/errors");
    assert(er.body.items.some((e: { error_kind: string }) => e.error_kind === "session"));
    assertEquals((await call(BUYER, "GET", "/admin/fragment/orders")).status, 403);
  });

  await t.step("ledger matches the orders", async () => {
    const bad = await sql(`select count(*) from fragment_orders o where
      (select coalesce(sum(amount),0) from balance_transactions b where b.reference_id = o.id) <> case when o.status = 'refunded' then 0 else -o.price_usd end`);
    assertEquals(bad, "0");
  });

  await tonapi.shutdown();
  await fragment.shutdown();
  await restShim.shutdown();
});
