// Exchange rates for USD accounting.
//
// The shop keeps every balance, price and ledger entry in USD. Two rates are
// needed and both come from tonapi.io (read-only, the same service the
// deposit scanner uses), from one request: the TON price in USD and in RUB.
//
//   tonUsd    — USD per 1 TON: crediting TON top-ups, showing amounts in Gram.
//   rubPerUsd — RUB per 1 USD (= TON in RUB / TON in USD): converting LZT
//               lot prices. LZT.Market returns lot prices in RUB (rub_price)
//               and has no USD price field, and fast-buy must be paid in the
//               LZT account currency, which stays RUB.
//
// Rates are cached for 10 minutes in lzt_cache so that the price shown in the
// catalog and the price checked at purchase use the same rate. If tonapi is
// down, the last rate up to 24 hours old is used; older than that, money
// operations stop rather than run on a guessed rate.

import { db } from "./db.ts";
import { HttpError } from "./http.ts";
import { tonapi } from "./ton.ts";

export interface Rates {
  tonUsd: number;
  rubPerUsd: number;
  /** KZT per 1 USD, shown next to Stars/Premium prices; null if tonapi has none. */
  kztPerUsd?: number | null;
  fetchedAt: string;
}

const KEY = "fx:rates";
const TTL_MS = 10 * 60_000;
const STALE_MS = 24 * 3600_000;

async function fetchRates(): Promise<Rates> {
  const r = await tonapi<{ rates?: Record<string, { prices?: Record<string, number> }> }>(
    "/v2/rates?tokens=ton&currencies=usd,rub,kzt",
  );
  const p = Object.values(r.rates ?? {})[0]?.prices ?? {};
  const usd = Number(p.USD ?? p.usd);
  const rub = Number(p.RUB ?? p.rub);
  if (!(usd > 0) || !(rub > 0)) throw new Error("tonapi: no TON/USD or TON/RUB price");
  const rubPerUsd = rub / usd;
  // Sanity bounds: a broken feed must not reprice the whole catalog.
  if (rubPerUsd < 20 || rubPerUsd > 1000) throw new Error(`tonapi: implausible RUB/USD ${rubPerUsd}`);
  const kzt = Number(p.KZT ?? p.kzt);
  const kztPerUsd = kzt > 0 && kzt / usd > 100 && kzt / usd < 5000 ? Number((kzt / usd).toFixed(4)) : null;
  return { tonUsd: usd, rubPerUsd: Number(rubPerUsd.toFixed(6)), kztPerUsd, fetchedAt: new Date().toISOString() };
}

let memo: { at: number; rates: Rates } | null = null;

export async function getRates(): Promise<Rates> {
  const now = Date.now();
  if (memo && now - memo.at < 30_000) return memo.rates;
  const { data: row } = await db().from("lzt_cache").select("payload, expires_at").eq("key", KEY).maybeSingle();
  const cachedRates = row?.payload as Rates | undefined;
  if (row && cachedRates && new Date(row.expires_at).getTime() > now) {
    memo = { at: now, rates: cachedRates };
    return cachedRates;
  }
  try {
    const fresh = await fetchRates();
    await db().from("lzt_cache").upsert({
      key: KEY,
      payload: fresh as unknown as Record<string, unknown>,
      expires_at: new Date(now + TTL_MS).toISOString(),
    });
    memo = { at: now, rates: fresh };
    return fresh;
  } catch (e) {
    console.error("fx:", (e as Error).message);
    if (cachedRates && now - new Date(cachedRates.fetchedAt).getTime() < STALE_MS) return cachedRates;
    throw new HttpError(503, "rate_unavailable", "Не удалось получить курс валют, попробуйте через минуту");
  }
}

/** LZT RUB amount -> USD (unrounded). */
export function rubToUsd(rub: number, r: Rates): number {
  return rub / r.rubPerUsd;
}

/** USD amount -> RUB for LZT filters. */
export function usdToRub(usd: number, r: Rates): number {
  return usd * r.rubPerUsd;
}

export function fmtUsd(v: number): string {
  return `$${(Math.round(v * 100) / 100).toFixed(2)}`;
}
