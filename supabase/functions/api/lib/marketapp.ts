// Server-side client for the Marketapp API (https://api.marketapp.org/docs/).
// The token lives only in the MARKETAPP_API_TOKEN secret and is sent as the
// bare `Authorization` header value (no "Bearer" prefix), as the docs require.
//
// Errors come as { detail: string, code?: string } or, for validation, as
// { detail: [{ loc, msg, type }] }. Prices are nanoGRAM decimal strings.

import { db, rpc } from "./db.ts";

export type MaErrorKind = "timeout" | "network" | "http" | "parse" | "config" | "rate_limited";

export class MaError extends Error {
  constructor(
    public kind: MaErrorKind,
    message: string,
    public status: number | null = null,
    public code: string | null = null,
    public retryAfter: number | null = null,
  ) {
    super(message);
  }
}

const BASE = (Deno.env.get("MARKETAPP_API_BASE") ?? "https://api.marketapp.org").replace(/\/+$/, "");
const LIMIT_PER_MIN = Number(Deno.env.get("MARKETAPP_RATE_LIMIT") ?? 60);

export type RentCategory = "numbers" | "usernames" | "gifts";
export const CATEGORIES: RentCategory[] = ["numbers", "usernames", "gifts"];

export function maConfigured(): boolean {
  return !!Deno.env.get("MARKETAPP_API_TOKEN");
}

async function logError(method: string, path: string, e: MaError, body: string | null, orderId?: string) {
  try {
    await db().from("rent_api_errors").insert({
      method, endpoint: path.slice(0, 300), http_status: e.status, error_kind: e.kind, error_code: e.code,
      message: e.message.slice(0, 1000), response_body: body ? body.slice(0, 4000) : null, order_id: orderId ?? null,
    });
  } catch (err) {
    console.error("failed to log Marketapp error", err);
  }
}

export async function logRentError(kind: string, endpoint: string, message: string, orderId?: string) {
  try {
    await db().from("rent_api_errors").insert({ method: "-", endpoint, error_kind: kind, message: message.slice(0, 1000), order_id: orderId ?? null });
  } catch (err) {
    console.error("failed to log rent error", err);
  }
}

export interface MaRequest {
  method?: "GET" | "POST";
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  timeoutMs?: number;
  orderId?: string;
  /** HTTP statuses that are an expected answer, not a fault of the integration (not logged). */
  quietStatuses?: number[];
}

export async function ma<T = Record<string, unknown>>(path: string, opts: MaRequest = {}): Promise<T> {
  const token = Deno.env.get("MARKETAPP_API_TOKEN");
  const method = opts.method ?? "GET";
  if (!token) throw new MaError("config", "MARKETAPP_API_TOKEN не задан");

  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: "marketapp", p_limit: LIMIT_PER_MIN, p_window_seconds: 60 });
  if (!ok) throw new MaError("rate_limited", "Превышен лимит запросов к Marketapp (локальный)");

  const qs = new URLSearchParams(
    Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]),
  );
  const url = `${BASE}${path}${qs.toString() ? `?${qs}` : ""}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? (method === "GET" ? 12_000 : 20_000));

  let res: Response;
  let text = "";
  try {
    res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: { Authorization: token, Accept: "application/json", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    text = await res.text();
  } catch (e) {
    const err = (e as Error).name === "AbortError"
      ? new MaError("timeout", "Marketapp не ответил вовремя")
      : new MaError("network", `Marketapp недоступен: ${(e as Error).message}`);
    await logError(method, path, err, null, opts.orderId);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let data: unknown = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = null; }

  if (!res.ok || data === null) {
    const d = (data ?? {}) as { detail?: unknown; code?: unknown };
    const detail = Array.isArray(d.detail)
      ? d.detail.map((x) => `${(x as { loc?: unknown[] }).loc?.slice(1).join(".") ?? ""}: ${(x as { msg?: string }).msg ?? ""}`).join("; ")
      : typeof d.detail === "string" ? d.detail
      : d.detail && typeof d.detail === "object"
      ? String((d.detail as { reason?: unknown; message?: unknown }).reason ?? (d.detail as { message?: unknown }).message ?? "")
      : "";
    const retry = Number(res.headers.get("retry-after"));
    let err: MaError;
    if (data === null && res.ok) err = new MaError("parse", "Marketapp вернул не JSON", res.status);
    else if (res.status === 429) err = new MaError("rate_limited", detail || "Marketapp: слишком много запросов", 429, d.code ? String(d.code) : null, retry > 0 ? retry : null);
    else err = new MaError("http", detail || `Marketapp HTTP ${res.status}`, res.status, d.code ? String(d.code) : null, retry > 0 ? retry : null);
    if (!opts.quietStatuses?.includes(res.status)) await logError(method, path, err, text, opts.orderId);
    throw err;
  }
  return data as T;
}

// ------------------------------------------------------------ types

export interface NftAttribute { trait_type: string; value: string | number }

export interface RentItem {
  nft_address: string;
  nft_name: string;
  owner: string;
  attributes: NftAttribute[];
  min_duration: number;
  max_duration: number;
  price_per_day: string;
  discount_per_day: number;
  listed_at: number | null;
  is_sellable_during_rent?: boolean;
}

export interface RentedItem {
  nft_address: string;
  nft_name: string;
  duration: number;
  price_per_day: string;
  end_time: number;
  extend_duration: number;
  is_sellable_during_rent?: boolean;
}

export interface TonTxMessage { address: string; amount: string; payload: string | null; stateInit?: string | null }
export interface TonTx { validUntil: number; messages: TonTxMessage[] }

export async function listForRent(category: RentCategory, q: { cursor?: string | null; sort_by?: string; limit?: number }) {
  return await ma<{ cursor: string | null; items: RentItem[] }>(`/v1/rent/${category}/`, {
    query: { cursor: q.cursor ?? undefined, sort_by: q.sort_by, limit: q.limit ?? 20 },
  });
}

/** All active rentals of the token owner (paged by Marketapp, up to `max`). */
export async function myRented(max = 1000): Promise<RentedItem[]> {
  const out: RentedItem[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 50 && out.length < max; i++) {
    const r: { cursor: string | null; items: RentedItem[] } = await ma("/v1/rent/my-rented/", { query: { cursor: cursor ?? undefined, limit: 100 } });
    out.push(...(r.items ?? []));
    if (!r.cursor || !r.items?.length || r.cursor === cursor) break;
    cursor = r.cursor;
  }
  return out;
}

export function txTotalNano(tx: TonTx): bigint {
  return tx.messages.reduce((s, m) => s + BigInt(m.amount), 0n);
}

export function validTx(x: unknown): x is TonTx {
  const t = x as TonTx;
  return !!t && typeof t.validUntil === "number" && Array.isArray(t.messages) && t.messages.length > 0 && t.messages.length <= 4 &&
    t.messages.every((m) => typeof m.address === "string" && /^\d+$/.test(String(m.amount)));
}
