// End-to-end test of TON / USD₮ top-ups: real Edge Function code, real
// Postgres (via PostgREST), a real Ed25519 TON Connect proof from a real
// wallet v4 state init, and a local stand-in for the read-only tonapi.io
// HTTP API that exists only inside this test.
//
// Run: see supabase/tests/README.md

import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1";
import { Address, beginCell, Cell, contractAddress, storeStateInit } from "npm:@ton/core@0.60.1";
import { WalletContractV4 } from "npm:@ton/ton@15.1.0";
import { Buffer } from "node:buffer";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
const SERVICE_JWT = Deno.env.get("TEST_SERVICE_JWT")!;
const BOT = "123456:TEST_BOT_TOKEN";
const USDT = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
const USDT_RAW = Address.parse(USDT).toRawString();
const FAKE_JETTON_RAW = "0:" + "ee".repeat(32);
const SHOP_RAW = "0:" + "5a".repeat(32);
const BUYER_JETTON_WALLET = "0:" + "bb".repeat(32);

// ------------------------------------------------ buyer's wallet
const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair;
const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
const wallet = WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(pub) });
const stateInitB64 = beginCell().store(storeStateInit(wallet.init)).endCell().toBoc().toString("base64");
const BUYER_RAW = contractAddress(0, wallet.init).toRawString();

// ------------------------------------------------ fake tonapi
type Ev = { event_id: string; lt: number; timestamp: number; in_progress?: boolean; actions: unknown[] };
const events: Ev[] = [];
const tonapiCalls: string[] = [];
const tonapi = Deno.serve({ port: 54410, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  tonapiCalls.push(`${req.method} ${u.pathname}`);
  if (u.pathname === "/v2/rates") {
    // TON = $3 = 240 ₽ → 80 ₽ per $1.
    assertEquals(u.searchParams.get("tokens"), "ton");
    return Response.json({ rates: { TON: { prices: { USD: 3, RUB: 240 } } } });
  }
  if (u.pathname === "/v2/tonconnect/stateinit") {
    const b = await req.json();
    const init = Cell.fromBase64(b.state_init);
    assert(init);
    return Response.json({ public_key: Array.from(pub, (x) => x.toString(16).padStart(2, "0")).join(""), address: BUYER_RAW });
  }
  if (u.pathname === `/v2/accounts/${BUYER_RAW}/jettons/${USDT}`) {
    return Response.json({ balance: "50000000", wallet_address: { address: BUYER_JETTON_WALLET } });
  }
  if (u.pathname.startsWith("/v2/accounts/") && u.pathname.endsWith("/jettons/" + USDT)) {
    return Response.json({ error: "not found" }, { status: 404 });
  }
  if (u.pathname === `/v2/accounts/${SHOP_RAW}/events`) {
    const before = u.searchParams.get("before_lt");
    const list = [...events].sort((a, b) => b.lt - a.lt).filter((e) => !before || e.lt < Number(before));
    return Response.json({ events: list.slice(0, 100), next_from: 0 });
  }
  return Response.json({ error: "unexpected " + u.pathname }, { status: 500 });
});

// Telegram Bot API calls are captured, not sent.
const tgMessages: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.telegram.org/")) {
    tgMessages.push(JSON.parse(String(init?.body)).text);
    return Response.json({ ok: true });
  }
  return realFetch(input, init);
}) as typeof fetch;

// ------------------------------------------- /rest/v1 → PostgREST shim
const restShim = Deno.serve({ port: 54321, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const target = REST + u.pathname.replace(/^\/rest\/v1/, "") + u.search;
  const headers = new Headers(req.headers);
  headers.delete("host");
  const r = await realFetch(target, { method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined });
  return new Response(r.body, { status: r.status, headers: r.headers });
});

// ---------------------------------------------- function under test
const key = new Uint8Array(32); crypto.getRandomValues(key);
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54321");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_JWT);
Deno.env.set("TELEGRAM_BOT_TOKEN", BOT);
Deno.env.set("LZT_API_TOKEN", "test-lzt-token");
Deno.env.set("LZT_API_BASE", "http://127.0.0.1:1");
Deno.env.set("TONAPI_BASE", "http://127.0.0.1:54410");
Deno.env.set("CREDENTIALS_KEY", btoa(String.fromCharCode(...key)));
Deno.env.set("ADMIN_TELEGRAM_IDS", "1");
Deno.env.set("CRON_SECRET", "cron-secret-123");
Deno.env.set("TONCONNECT_DOMAINS", "steaqel-dot.github.io");

const { handle } = await import("../functions/api/index.ts");
const { signInitData } = await import("../functions/api/lib/telegram.ts");

async function call(tgId: number | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { "content-type": "application/json", ...headers };
  if (tgId) h["x-telegram-init-data"] = await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tgId, first_name: `U${tgId}` }) }, BOT);
  const res = await handle(new Request(`http://fn/api${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined }));
  return { status: res.status, body: await res.json() };
}
async function sql(query: string) {
  const p = new Deno.Command("psql", { args: ["-h", "/var/tmp/hmpg", "-p", "54329", "-U", "postgres", "-qAtX", "-c", query], stdout: "piped", stderr: "piped" });
  const o = await p.output();
  if (!o.success) throw new Error(new TextDecoder().decode(o.stderr));
  return new TextDecoder().decode(o.stdout).trim();
}
const balance = async (tg: number) => Number(await sql(`select balance from users where telegram_id=${tg}`));

const enc = new TextEncoder();
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
/** Builds a ton_proof exactly as a wallet does (TON Connect spec). */
async function makeProof(payload: string, domain = "steaqel-dot.github.io", ts = Math.floor(Date.now() / 1000)) {
  const a = Address.parse(BUYER_RAW);
  const wc = new Uint8Array(4); new DataView(wc.buffer).setInt32(0, a.workChain, false);
  const d = enc.encode(domain);
  const dl = new Uint8Array(4); new DataView(dl.buffer).setUint32(0, d.length, true);
  const t = new Uint8Array(8); new DataView(t.buffer).setBigUint64(0, BigInt(ts), true);
  const msg = cat(enc.encode("ton-proof-item-v2/"), wc, new Uint8Array(a.hash), dl, d, t, enc.encode(payload));
  const full = cat(new Uint8Array([0xff, 0xff]), enc.encode("ton-connect"), await sha(msg));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, (await sha(full)) as BufferSource));
  return { timestamp: ts, domain: { lengthBytes: d.length, value: domain }, payload, signature: btoa(String.fromCharCode(...sig)) };
}
function jettonIn(id: string, lt: number, units: string, comment: string | null, master = USDT_RAW, inProgress = false): Ev {
  return { event_id: id, lt, timestamp: Math.floor(Date.now() / 1000), in_progress: inProgress, actions: [{
    type: "JettonTransfer", status: "ok", base_transactions: [`tx-${id}`],
    JettonTransfer: { sender: { address: BUYER_RAW }, recipient: { address: SHOP_RAW }, amount: units, comment, jetton: { address: master } },
  }] };
}
function tonIn(id: string, lt: number, nano: number, comment: string | null): Ev {
  return { event_id: id, lt, timestamp: Math.floor(Date.now() / 1000), actions: [{
    type: "TonTransfer", status: "ok", base_transactions: [`tx-${id}`],
    TonTransfer: { sender: { address: BUYER_RAW }, recipient: { address: SHOP_RAW }, amount: nano, comment },
  }] };
}

// --------------------------------------------------------------- tests
Deno.test({ name: "deposit flow", sanitizeOps: false, sanitizeResources: false }, async (t) => {
  await sql("truncate chain_payments, deposit_invoices, ton_wallets, account_order_events, balance_transactions, account_orders, lzt_cache, lzt_rate_buckets, users cascade");
  await sql("delete from app_settings where key like 'deposits.%'");
  const U = 7001, U2 = 7002;

  await t.step("deposits are off until the admin sets the shop wallet", async () => {
    assertEquals((await call(U, "GET", "/wallet")).body.enabled, false);
    assertEquals((await call(U, "POST", "/deposits", { asset: "usdt", amountUsd: 10, idempotencyKey: crypto.randomUUID() })).status, 503);
    assertEquals((await call(U, "PUT", "/admin/payments/config", { deposits: { address: SHOP_RAW, minUsd: 1, maxUsd: 1000 } })).status, 403);
    assertEquals((await call(1, "PUT", "/admin/payments/config", { deposits: { address: "not-an-address", minUsd: 1, maxUsd: 1000 } })).status, 400);
    const r = await call(1, "PUT", "/admin/payments/config", { deposits: { address: Address.parse(SHOP_RAW).toString(), minUsd: 1, maxUsd: 1000 }, alerts: { lowBalanceUsd: 5 } });
    assertEquals(r.status, 200);
    assertEquals((await call(U, "GET", "/wallet")).body.enabled, true);
  });

  await t.step("first scan only sets the cursor (old history is not credited)", async () => {
    events.push(tonIn("old1", 100, 5_000_000_000, "HMAAAAAAAA"));
    const r = await call(1, "POST", "/admin/payments/scan");
    assertEquals(r.status, 200);
    assertEquals(await sql("select count(*) from chain_payments where status='credited'"), "0");
  });

  await t.step("wallet linking requires a valid ton_proof for this user", async () => {
    const { body: { payload } } = await call(U, "POST", "/wallet/proof-payload");
    const proof = await makeProof(payload);
    // wrong domain / foreign payload / bad signature are refused
    assertEquals((await call(U, "POST", "/wallet/link", { address: BUYER_RAW, stateInit: stateInitB64, proof: await makeProof(payload, "evil.example") })).status, 400);
    const other = (await call(U2, "POST", "/wallet/proof-payload")).body.payload;
    assertEquals((await call(U, "POST", "/wallet/link", { address: BUYER_RAW, stateInit: stateInitB64, proof: await makeProof(other) })).status, 400);
    const bad = { ...proof, signature: btoa(String.fromCharCode(...new Uint8Array(64))) };
    assertEquals((await call(U, "POST", "/wallet/link", { address: BUYER_RAW, stateInit: stateInitB64, proof: bad })).status, 400);
    // address that does not match the state init
    assertEquals((await call(U, "POST", "/wallet/link", { address: SHOP_RAW, stateInit: stateInitB64, proof })).status, 400);

    const ok = await call(U, "POST", "/wallet/link", { address: BUYER_RAW, stateInit: stateInitB64, proof });
    assertEquals(ok.status, 200, JSON.stringify(ok.body));
    assertEquals(ok.body.wallet.raw, BUYER_RAW);
    // the same wallet cannot be linked to another account
    const p2 = (await call(U2, "POST", "/wallet/proof-payload")).body.payload;
    assertEquals((await call(U2, "POST", "/wallet/link", { address: BUYER_RAW, stateInit: stateInitB64, proof: await makeProof(p2) })).status, 409);
  });

  let usdtInv: { id: string; code: string; amountCoin: string };
  await t.step("USD₮ invoice: 1:1 with USD, TON Connect jetton transfer to the shop", async () => {
    assertEquals((await call(U, "POST", "/deposits", { asset: "usdt", amountUsd: 0.5, idempotencyKey: crypto.randomUUID() })).status, 400);
    const k = crypto.randomUUID();
    const r = await call(U, "POST", "/deposits", { asset: "usdt", amountUsd: 10, idempotencyKey: k });
    assertEquals(r.status, 200, JSON.stringify(r.body));
    const inv = r.body.invoice;
    assertEquals(inv.amountCoin, "10");
    assertMatch(inv.code, /^HM[A-Z2-9]{8}$/);
    const again = await call(U, "POST", "/deposits", { asset: "usdt", amountUsd: 10, idempotencyKey: k });
    assertEquals(again.body.invoice.id, inv.id);

    const msg = inv.tonconnect.messages[0];
    assertEquals(Address.parse(msg.address).toRawString(), BUYER_JETTON_WALLET);
    const s = Cell.fromBase64(msg.payload).beginParse();
    assertEquals(s.loadUint(32), 0x0f8a7ea5);
    s.loadUintBig(64);
    assertEquals(s.loadCoins(), 10_000_000n);
    assertEquals(s.loadAddress().toRawString(), SHOP_RAW);
    assertEquals(s.loadAddress().toRawString(), BUYER_RAW);
    assertEquals(s.loadBit(), false);
    assert(s.loadCoins() > 0n);
    assertEquals(s.loadBit(), true);
    const c = s.loadRef().beginParse();
    assertEquals(c.loadUint(32), 0);
    assertEquals(c.loadStringTail(), inv.code);
    assert(inv.link.includes(`jetton=${USDT}`));
    usdtInv = inv;
  });

  await t.step("payment is credited only from the blockchain, exactly once", async () => {
    assertEquals((await call(U, "GET", `/deposits/${usdtInv.id}`)).body.invoice.status, "pending");
    events.push(jettonIn("fake", 200, "10000000", usdtInv.code, FAKE_JETTON_RAW));   // fake "USDT" jetton
    events.push(jettonIn("pending", 205, "10000000", usdtInv.code, USDT_RAW, true)); // still in progress
    events.push(jettonIn("real", 210, "10000000", `оплата ${usdtInv.code.toLowerCase()}`));
    await new Promise((r) => setTimeout(r, 4100)); // user polling is throttled to one scan per 4 s
    const r = await call(U, "GET", `/deposits/${usdtInv.id}`);
    assertEquals(r.body.invoice.status, "paid");
    assertEquals(r.body.invoice.creditedUsd, 10);
    assertEquals(await balance(U), 10);
    // repeated scans do not credit again
    await call(1, "POST", "/admin/payments/scan");
    await call(1, "POST", "/admin/payments/scan");
    assertEquals(await balance(U), 10);
    assertEquals(await sql("select count(*) from chain_payments where tx_key like '%fake%'"), "0");
  });

  await t.step("in-progress transfer is picked up once it completes", async () => {
    const ev = events.find((e) => e.event_id === "pending")!;
    ev.in_progress = false;
    await call(1, "POST", "/admin/payments/scan");
    // second payment to an already paid invoice: credited at min(locked, current) rate
    assertEquals(await balance(U), 20);
  });

  await t.step("TON invoice and an unmatched transfer; admin credits it once", async () => {
    const r = await call(U, "POST", "/deposits", { asset: "ton", amountUsd: 6, idempotencyKey: crypto.randomUUID() });
    assertEquals(r.body.invoice.amountCoin, "2");
    const m = r.body.invoice.tonconnect.messages[0];
    assertEquals(Address.parse(m.address).toRawString(), SHOP_RAW);
    assertEquals(m.amount, "2000000000");
    events.push(tonIn("ton1", 300, 2_000_000_000, r.body.invoice.code));
    events.push(tonIn("nocode", 310, 1_000_000_000, "привет"));
    events.push(tonIn("dust", 320, 1000, "spam"));
    tgMessages.length = 0;
    await call(1, "POST", "/admin/payments/scan");
    assertEquals(await balance(U), 26);
    assert(tgMessages.some((x) => x.includes("не сопоставлен")), "admin is notified about the unmatched payment");
    assertEquals(await sql("select count(*) from chain_payments where tx_key like '%dust%'"), "0");

    const list = await call(1, "GET", "/admin/payments?status=unmatched");
    assertEquals(list.body.payments.length, 1);
    const pid = list.body.payments[0].id;
    assertEquals((await call(U, "POST", `/admin/payments/${pid}/credit`, { telegramId: U, amountUsd: 3 })).status, 403);
    const res = await Promise.all([1, 2, 3].map(() => call(1, "POST", `/admin/payments/${pid}/credit`, { telegramId: U, amountUsd: 3 })));
    assertEquals(res.filter((x) => x.status === 200).length, 1);
    assertEquals(await balance(U), 29);
    // ledger entries name the coin as Gram
    assertEquals(await sql("select count(*) from balance_transactions where comment like 'Пополнение Gram%'"), "2");
  });

  await t.step("ledger equals balance; overview shows what is owed", async () => {
    assertEquals(Number(await sql(`select sum(amount) from balance_transactions where user_id=(select id from users where telegram_id=${U})`)), await balance(U));
    const o = await call(1, "GET", "/admin/overview");
    assertEquals(o.status, 200);
    assertEquals(o.body.funds.owedUsd, 29);
  });

  await t.step("/rates gives the TON price for showing amounts in Gram", async () => {
    const r = await call(U, "GET", "/rates");
    assertEquals(r.status, 200);
    assertEquals(r.body.tonUsd, 3);
  });

  await t.step("cron scan endpoint", async () => {
    const r = await call(null, "POST", "/cron/reconcile", undefined, { "x-cron-secret": "cron-secret-123" });
    assertEquals(r.status, 200);
    assert(r.body.deposits && !r.body.deposits.error, JSON.stringify(r.body));
  });

  await tonapi.shutdown();
  await restShim.shutdown();
});
