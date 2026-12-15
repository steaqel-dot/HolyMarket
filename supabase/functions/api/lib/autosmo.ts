// Server-side client for the AutoSMO SMM API v2 (https://autosmo.com/api).
//
// One endpoint, POST only, form-encoded body, JSON back. The key is sent as
// the `key` field and lives only in the AUTOSMO_API_KEY secret: it is never
// returned to a client, never logged, and stripped from anything stored.
//
// A refusal comes back as HTTP 200 with { "error": "..." }. Requests for
// several ids at once can carry per-entry errors in an otherwise good answer.

import { db } from "./db.ts";

export type SmoErrorKind = "timeout" | "network" | "http" | "parse" | "config" | "api";

export class SmoError extends Error {
  constructor(public kind: SmoErrorKind, message: string, public status: number | null = null) {
    super(message);
  }
}

const URL_V2 = (Deno.env.get("AUTOSMO_API_URL") ?? "https://autosmo.com/api/v2").trim();

export function smoConfigured(): boolean {
  return !!Deno.env.get("AUTOSMO_API_KEY");
}

/** Removes the key from any text that may be stored or shown. */
export function scrub(text: string | null | undefined): string | null {
  if (text == null) return null;
  const key = Deno.env.get("AUTOSMO_API_KEY");
  let t = text;
  if (key && key.length >= 4) t = t.split(key).join("***");
  return t.replace(/([?&\s"']key["']?\s*[:=]\s*["']?)[^&"'\s,}]+/gi, "$1***");
}

export async function logSmoError(action: string, e: SmoError, body: string | null, orderId?: string) {
  try {
    await db().from("smm_api_errors").insert({
      action, http_status: e.status, error_kind: e.kind, message: scrub(e.message)?.slice(0, 1000) ?? null,
      response_body: scrub(body)?.slice(0, 4000) ?? null, order_id: orderId ?? null,
    });
  } catch (err) {
    console.error("failed to log AutoSMO error", (err as Error).message);
  }
}

interface CallOpts { timeoutMs?: number; orderId?: string; quiet?: boolean }

async function call<T>(action: string, params: Record<string, string | number>, opts: CallOpts = {}): Promise<T> {
  const key = Deno.env.get("AUTOSMO_API_KEY");
  if (!key) throw new SmoError("config", "AUTOSMO_API_KEY не задан");
  const body = new URLSearchParams({ key, action });
  for (const [k, v] of Object.entries(params)) body.set(k, String(v));

  const ctrl = new AbortController();
  // AUTOSMO_TIMEOUT_MS caps every call (tests); production uses the per-call defaults.
  const cap = Number(Deno.env.get("AUTOSMO_TIMEOUT_MS")) || Infinity;
  const timer = setTimeout(() => ctrl.abort(), Math.min(opts.timeoutMs ?? 20_000, cap));
  let res: Response;
  let text = "";
  try {
    res = await fetch(URL_V2, {
      method: "POST", signal: ctrl.signal, body,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    });
    text = await res.text();
  } catch (e) {
    const err = (e as Error).name === "AbortError"
      ? new SmoError("timeout", "AutoSMO не ответил вовремя")
      : new SmoError("network", `AutoSMO недоступен: ${scrub((e as Error).message)}`);
    await logSmoError(action, err, null, opts.orderId);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let data: unknown;
  try { data = text ? JSON.parse(text) : null; } catch { data = undefined; }
  if (!res.ok) {
    const msg = data && typeof data === "object" && "error" in (data as object) ? String((data as { error: unknown }).error) : "";
    const err = new SmoError("http", msg || `AutoSMO HTTP ${res.status}`, res.status);
    await logSmoError(action, err, text, opts.orderId);
    throw err;
  }
  if (data === undefined || data === null) {
    const err = new SmoError("parse", "AutoSMO вернул не JSON", res.status);
    await logSmoError(action, err, text, opts.orderId);
    throw err;
  }
  if (!Array.isArray(data) && typeof data === "object" && "error" in (data as object)) {
    const err = new SmoError("api", String((data as { error: unknown }).error).slice(0, 300), res.status);
    if (!opts.quiet) await logSmoError(action, err, text, opts.orderId);
    throw err;
  }
  return data as T;
}

// ------------------------------------------------------------- calls

export interface SmoService {
  service: number;
  name: string;
  type: string;
  category: string;
  rate: number;
  min: number;
  max: number;
  refill: boolean;
  cancel: boolean;
  description: string | null;
}

const bool = (v: unknown) => v === true || v === 1 || v === "1" || v === "true";

export async function services(): Promise<SmoService[]> {
  const r = await call<unknown>("services", {}, { timeoutMs: 30_000 });
  if (!Array.isArray(r)) throw new SmoError("parse", "Неожиданный ответ services");
  const out: SmoService[] = [];
  for (const x of r as Record<string, unknown>[]) {
    const id = Number(x.service), rate = Number(x.rate), min = Number(x.min), max = Number(x.max);
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(rate) || rate < 0) continue;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min <= 0 || max < min) continue;
    out.push({
      service: id, name: String(x.name ?? "").slice(0, 300), type: String(x.type ?? "Default").slice(0, 60),
      category: String(x.category ?? "").slice(0, 200), rate, min, max, refill: bool(x.refill), cancel: bool(x.cancel),
      description: typeof x.description === "string" && x.description.trim() ? x.description.slice(0, 2000) : null,
    });
  }
  return out;
}

export async function balance(): Promise<{ balance: number; currency: string }> {
  const r = await call<{ balance?: unknown; currency?: unknown }>("balance", {}, { timeoutMs: 12_000 });
  const b = Number(r.balance);
  if (!Number.isFinite(b)) throw new SmoError("parse", "Неожиданный ответ balance");
  return { balance: b, currency: String(r.currency ?? "").toUpperCase() };
}

/**
 * Places an order. A timeout here does NOT mean the order failed: the caller
 * must not resend it (AutoSMO has no idempotency key).
 */
export async function addOrder(p: { service: number; link: string; quantity: number }, orderId: string): Promise<number> {
  const r = await call<{ order?: unknown }>("add", { service: p.service, link: p.link, quantity: p.quantity }, { timeoutMs: 25_000, orderId });
  const id = Number(r.order);
  if (!Number.isInteger(id) || id <= 0) throw new SmoError("parse", "AutoSMO не вернул номер заказа");
  return id;
}

export interface SmoStatus {
  charge: number | null;
  start_count: number | null;
  status: string;
  remains: number | null;
  currency: string | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

function parseStatus(x: Record<string, unknown>): SmoStatus {
  return {
    charge: num(x.charge), start_count: num(x.start_count) == null ? null : Math.trunc(num(x.start_count)!),
    status: String(x.status ?? ""), remains: num(x.remains) == null ? null : Math.trunc(num(x.remains)!),
    currency: x.currency ? String(x.currency) : null,
  };
}

/** Status of up to 100 orders in one call. Per-entry errors come back as { error }. */
export async function statuses(ids: number[]): Promise<Record<string, SmoStatus | { error: string }>> {
  if (!ids.length) return {};
  if (ids.length > 100) throw new Error("max 100 ids");
  const r = await call<Record<string, Record<string, unknown>>>("status", { orders: ids.join(",") }, { timeoutMs: 20_000 });
  const out: Record<string, SmoStatus | { error: string }> = {};
  for (const id of ids) {
    const x = r?.[String(id)];
    if (!x || typeof x !== "object") out[String(id)] = { error: "Нет в ответе" };
    else if ("error" in x) out[String(id)] = { error: String(x.error) };
    else out[String(id)] = parseStatus(x);
  }
  return out;
}

export async function status(id: number): Promise<SmoStatus> {
  return parseStatus(await call<Record<string, unknown>>("status", { order: id }, { timeoutMs: 15_000 }));
}

/** Asks for a refill (only where the catalogue says refill: true). Returns the refill id. */
export async function refill(id: number, orderId: string): Promise<string> {
  const r = await call<{ refill?: unknown }>("refill", { order: id }, { orderId });
  if (r.refill && typeof r.refill === "object" && "error" in (r.refill as object)) {
    throw new SmoError("api", String((r.refill as { error: unknown }).error));
  }
  if (r.refill === undefined || r.refill === null || r.refill === "") throw new SmoError("parse", "AutoSMO не вернул номер докрутки");
  return String(r.refill);
}

export async function refillStatus(refillId: string): Promise<string> {
  const r = await call<{ status?: unknown }>("refill_status", { refill: refillId });
  if (r.status && typeof r.status === "object") throw new SmoError("api", String((r.status as { error?: unknown }).error ?? "Ошибка"));
  return String(r.status ?? "");
}

/** Asks to cancel (only where the catalogue says cancel: true). The refund follows from the status. */
export async function cancel(id: number, orderId: string): Promise<void> {
  const r = await call<unknown>("cancel", { orders: String(id) }, { orderId });
  const entry = Array.isArray(r) ? (r as Record<string, unknown>[]).find((x) => Number(x.order) === id) : null;
  const c = entry?.cancel;
  if (c && typeof c === "object" && "error" in (c as object)) throw new SmoError("api", String((c as { error: unknown }).error));
  if (!entry) throw new SmoError("parse", "AutoSMO не подтвердил отмену");
}
