// TON network helpers: addresses, read-only blockchain API (tonapi.io),
// TON Connect ton_proof verification and transfer payloads.
//
// The server never has a private key. It only reads public blockchain data
// and builds unsigned messages that the buyer signs in their own wallet.

import { Address, beginCell, Cell, contractAddress, loadStateInit } from "npm:@ton/core@0.60.1";
import { HttpError } from "./http.ts";

// USD₮ on TON (official Tether jetton master).
export const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";
export const USDT_MASTER_RAW = Address.parse(USDT_MASTER).toRawString();

export type Asset = "ton" | "usdt";
export const DECIMALS: Record<Asset, number> = { ton: 9, usdt: 6 };

const TONAPI = (Deno.env.get("TONAPI_BASE") ?? "https://tonapi.io").replace(/\/+$/, "");

// ---------------------------------------------------------- addresses

/** Parses any TON address form; returns null when invalid. */
export function parseAddress(s: string): Address | null {
  try {
    return Address.parse(String(s ?? "").trim());
  } catch {
    return null;
  }
}

export function rawOf(s: string): string | null {
  return parseAddress(s)?.toRawString() ?? null;
}

/** User-facing form (non-bounceable for wallets, as wallets display it). */
export function friendly(s: string): string {
  const a = parseAddress(s);
  return a ? a.toString({ bounceable: false, urlSafe: true }) : s;
}

// ------------------------------------------------------------- tonapi

export class TonApiError extends Error {
  constructor(message: string, public status: number | null = null) {
    super(message);
  }
}

async function tonapi<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const key = Deno.env.get("TONAPI_KEY");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 10_000);
  try {
    const res = await fetch(`${TONAPI}${path}`, {
      method: init.method ?? "GET",
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new TonApiError(`tonapi ${res.status}: ${text.slice(0, 200)}`, res.status);
    return JSON.parse(text) as T;
  } catch (e) {
    if (e instanceof TonApiError) throw e;
    throw new TonApiError((e as Error).name === "AbortError" ? "tonapi timeout" : `tonapi: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

/** RUB price of one coin. */
export async function rateRub(asset: Asset): Promise<number> {
  const token = asset === "ton" ? "ton" : USDT_MASTER;
  const r = await tonapi<{ rates?: Record<string, { prices?: Record<string, number> }> }>(
    `/v2/rates?tokens=${encodeURIComponent(token)}&currencies=rub`,
  );
  const entry = Object.values(r.rates ?? {})[0];
  const prices = entry?.prices ?? {};
  const v = Number(prices.RUB ?? prices.rub ?? Object.values(prices)[0]);
  if (!Number.isFinite(v) || v <= 0) throw new TonApiError("no RUB rate");
  return v;
}

/** The buyer's USDT jetton wallet (where a jetton transfer must be sent). */
export async function usdtWalletOf(ownerRaw: string): Promise<{ wallet: string; balance: bigint } | null> {
  try {
    const r = await tonapi<{ balance?: string; wallet_address?: { address?: string } }>(
      `/v2/accounts/${ownerRaw}/jettons/${USDT_MASTER}`,
    );
    const w = r.wallet_address?.address;
    return w ? { wallet: w, balance: BigInt(r.balance ?? "0") } : null;
  } catch (e) {
    if (e instanceof TonApiError && e.status === 404) return null;
    throw e;
  }
}

// ------------------------------------------------- incoming transfers

export interface IncomingTransfer {
  txKey: string;
  asset: Asset;
  amountUnits: bigint;
  fromRaw: string | null;
  comment: string | null;
  lt: bigint;
  timestamp: number;
}

interface RawAction {
  type?: string;
  status?: string;
  base_transactions?: string[];
  TonTransfer?: { sender?: { address?: string }; recipient?: { address?: string }; amount?: number | string; comment?: string };
  JettonTransfer?: {
    sender?: { address?: string };
    recipient?: { address?: string };
    amount?: string | number;
    comment?: string;
    jetton?: { address?: string };
  };
}
interface RawEvent { event_id: string; lt: number | string; timestamp: number; in_progress?: boolean; actions?: RawAction[] }

/**
 * Successful incoming TON and USD₮ transfers to `shopRaw`, newest first,
 * fetched back to `sinceLt` (exclusive). Events still in progress are
 * reported via `pendingMinLt` and not returned.
 */
export async function incomingTransfers(shopRaw: string, sinceLt: bigint | null, maxPages = 5): Promise<{
  transfers: IncomingTransfer[];
  maxLt: bigint | null;
  pendingMinLt: bigint | null;
}> {
  const transfers: IncomingTransfer[] = [];
  let maxLt: bigint | null = null;
  let pendingMinLt: bigint | null = null;
  let beforeLt: bigint | null = null;

  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({ limit: "100" });
    if (beforeLt !== null) q.set("before_lt", String(beforeLt));
    const r = await tonapi<{ events?: RawEvent[]; next_from?: number | string }>(
      `/v2/accounts/${shopRaw}/events?${q}`,
    );
    const events = r.events ?? [];
    let reachedCursor = false;
    for (const ev of events) {
      const lt = BigInt(ev.lt);
      if (sinceLt !== null && lt <= sinceLt) { reachedCursor = true; break; }
      if (ev.in_progress) {
        if (pendingMinLt === null || lt < pendingMinLt) pendingMinLt = lt;
        continue;
      }
      if (maxLt === null || lt > maxLt) maxLt = lt;
      (ev.actions ?? []).forEach((a, i) => {
        if (a.status !== "ok") return;
        const txId = a.base_transactions?.[0] ?? `${ev.event_id}:${i}`;
        if (a.type === "TonTransfer" && a.TonTransfer) {
          const t = a.TonTransfer;
          if (rawOf(t.recipient?.address ?? "") !== shopRaw) return;
          transfers.push({
            txKey: `ton:${txId}`, asset: "ton", amountUnits: BigInt(t.amount ?? 0),
            fromRaw: rawOf(t.sender?.address ?? ""), comment: t.comment ?? null, lt, timestamp: ev.timestamp,
          });
        } else if (a.type === "JettonTransfer" && a.JettonTransfer) {
          const t = a.JettonTransfer;
          // Only the genuine USD₮ master counts: fake "USDT" jettons are ignored.
          if (rawOf(t.jetton?.address ?? "") !== USDT_MASTER_RAW) return;
          if (rawOf(t.recipient?.address ?? "") !== shopRaw) return;
          transfers.push({
            txKey: `usdt:${txId}`, asset: "usdt", amountUnits: BigInt(t.amount ?? 0),
            fromRaw: rawOf(t.sender?.address ?? ""), comment: t.comment ?? null, lt, timestamp: ev.timestamp,
          });
        }
      });
    }
    // First run (no cursor) looks at the latest page only.
    if (reachedCursor || sinceLt === null || events.length < 100 || !r.next_from) break;
    beforeLt = BigInt(r.next_from);
  }
  return { transfers, maxLt, pendingMinLt };
}

// --------------------------------------------------------- ton_proof

export interface TonProof {
  timestamp: number;
  domain: { lengthBytes: number; value: string };
  payload: string;
  signature: string; // base64
}

const enc = new TextEncoder();

async function sha256(b: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function b64(s: string): Uint8Array {
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}
function b64url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmacKey(): Promise<CryptoKey> {
  const base = Deno.env.get("CREDENTIALS_KEY");
  if (!base) throw new HttpError(503, "not_configured", "Сервер не настроен: отсутствует CREDENTIALS_KEY");
  return await crypto.subtle.importKey("raw", await sha256(enc.encode(`hm-tonproof:${base}`)) as BufferSource,
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const PROOF_TTL_S = 15 * 60;

/** Stateless one-time-ish challenge bound to the user: ts | random | hmac. */
export async function issueProofPayload(userId: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const body = concat(new Uint8Array(new BigUint64Array([BigInt(ts)]).buffer), crypto.getRandomValues(new Uint8Array(12)));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), concat(body, enc.encode(userId)) as BufferSource));
  return b64url(concat(body, mac.slice(0, 16)));
}

async function checkProofPayload(payload: string, userId: string): Promise<boolean> {
  let raw: Uint8Array;
  try { raw = b64(payload); } catch { return false; }
  if (raw.length !== 36) return false;
  const body = raw.slice(0, 20);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), concat(body, enc.encode(userId)) as BufferSource)).slice(0, 16);
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= expected[i] ^ raw[20 + i];
  if (diff !== 0) return false;
  const ts = Number(new DataView(body.buffer, body.byteOffset, 8).getBigUint64(0, true));
  return Math.abs(Date.now() / 1000 - ts) <= PROOF_TTL_S;
}

export function allowedProofDomains(): string[] {
  return (Deno.env.get("TONCONNECT_DOMAINS") ?? "steaqel-dot.github.io").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Verifies a TON Connect ton_proof (https://docs.ton.org/develop/dapps/ton-connect/sign).
 * Public key: taken from the wallet's state init, whose hash must equal the
 * address, so the key cannot be substituted.
 */
export async function verifyTonProof(args: {
  userId: string;
  address: string;          // account.address, raw form
  stateInit: string;        // account.walletStateInit, base64 BoC
  proof: TonProof;
}): Promise<string> {
  const fail = (m: string): never => { throw new HttpError(400, "bad_proof", m); };
  const addr = parseAddress(args.address) ?? fail("Некорректный адрес кошелька");
  const p = args.proof;
  if (!p || typeof p.signature !== "string" || typeof p.payload !== "string") fail("Нет подписи кошелька");
  if (!allowedProofDomains().includes(String(p.domain?.value))) fail("Подпись выдана для другого сайта");
  if (!Number.isFinite(p.timestamp) || Math.abs(Date.now() / 1000 - p.timestamp) > PROOF_TTL_S) fail("Подпись устарела, подключите кошелёк заново");
  if (!(await checkProofPayload(p.payload, args.userId))) fail("Подпись не относится к этому входу, подключите кошелёк заново");

  // state init -> address check and public key
  let pubkey: Uint8Array | null = null;
  try {
    const si = loadStateInit(Cell.fromBase64(args.stateInit).beginParse());
    if (!contractAddress(addr.workChain, si).equals(addr)) fail("Кошелёк не соответствует адресу");
  } catch (e) {
    if (e instanceof HttpError) throw e;
    fail("Не удалось прочитать данные кошелька");
  }
  try {
    const r = await tonapi<{ public_key?: string; address?: string }>("/v2/tonconnect/stateinit", {
      method: "POST", body: { state_init: args.stateInit },
    });
    if (r.public_key && rawOf(r.address ?? "") === addr.toRawString()) {
      pubkey = Uint8Array.from(r.public_key.match(/../g)!.map((h) => parseInt(h, 16)));
    }
  } catch (e) {
    if (!(e instanceof TonApiError)) throw e;
  }
  if (!pubkey || pubkey.length !== 32) fail("Не удалось получить ключ кошелька, попробуйте позже");

  const wc = new Uint8Array(4);
  new DataView(wc.buffer).setInt32(0, addr.workChain, false);
  const dom = enc.encode(p.domain.value);
  const domLen = new Uint8Array(4);
  new DataView(domLen.buffer).setUint32(0, dom.length, true);
  const ts = new Uint8Array(8);
  new DataView(ts.buffer).setBigUint64(0, BigInt(p.timestamp), true);
  const msg = concat(enc.encode("ton-proof-item-v2/"), wc, new Uint8Array(addr.hash), domLen, dom, ts, enc.encode(p.payload));
  const full = concat(new Uint8Array([0xff, 0xff]), enc.encode("ton-connect"), await sha256(msg));
  const key = await crypto.subtle.importKey("raw", pubkey! as BufferSource, { name: "Ed25519" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64(p.signature) as BufferSource, await sha256(full) as BufferSource);
  if (!ok) fail("Подпись кошелька неверна");
  return addr.toRawString();
}

// -------------------------------------------------------- payloads

export function commentCell(text: string): Cell {
  return beginCell().storeUint(0, 32).storeStringTail(text).endCell();
}

/** TON Connect message for a TON transfer with a comment. */
export function tonTransferMessage(toRaw: string, nano: bigint, comment: string) {
  return {
    address: friendly(toRaw),
    amount: nano.toString(),
    payload: commentCell(comment).toBoc().toString("base64"),
  };
}

/**
 * TON Connect message for a USD₮ transfer: sent to the buyer's own USDT
 * jetton wallet, which forwards the tokens and the comment to the shop.
 */
export function usdtTransferMessage(senderJettonWalletRaw: string, ownerRaw: string, toRaw: string, units: bigint, comment: string) {
  const body = beginCell()
    .storeUint(0x0f8a7ea5, 32)                 // jetton transfer
    .storeUint(BigInt(Date.now()), 64)         // query_id
    .storeCoins(units)
    .storeAddress(Address.parse(toRaw))        // destination (shop)
    .storeAddress(Address.parse(ownerRaw))     // excess TON goes back to the buyer
    .storeBit(0)                               // no custom payload
    .storeCoins(1n)                            // forward 1 nanoTON so the shop gets the comment
    .storeBit(1)
    .storeRef(commentCell(comment))
    .endCell();
  return {
    address: Address.parse(senderJettonWalletRaw).toString({ bounceable: true, urlSafe: true }),
    amount: "50000000", // 0.05 TON for fees; the unused part is returned
    payload: body.toBoc().toString("base64"),
  };
}

/** ton:// link for wallets without TON Connect (USD₮ links are understood by Tonkeeper). */
export function transferLink(asset: Asset, toRaw: string, units: bigint, comment: string): string {
  const to = friendly(toRaw);
  const q = new URLSearchParams({ amount: units.toString(), text: comment });
  if (asset === "usdt") q.set("jetton", USDT_MASTER);
  return `ton://transfer/${to}?${q}`;
}

/** Formats integer units as a decimal string. */
export function formatUnits(units: bigint, asset: Asset): string {
  const d = DECIMALS[asset];
  const s = units.toString().padStart(d + 1, "0");
  const whole = s.slice(0, -d);
  const frac = s.slice(-d).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}
