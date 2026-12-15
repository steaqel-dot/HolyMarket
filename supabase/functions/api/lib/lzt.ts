// Server-side client for the LZT.Market API.
// The token lives only in the LZT_API_TOKEN secret of the Edge Function.
//
// Limits from the official docs: 120 requests/min overall, 20 requests/min
// for category search. They are enforced across all function instances via
// the hm_rate_take() database limiter, with some headroom.

import { db, rpc } from "./db.ts";
import { HttpError } from "./http.ts";

export type LztErrorKind = "timeout" | "network" | "http" | "rate_limited" | "parse" | "config" | "unavailable";

export class LztError extends Error {
  constructor(
    public kind: LztErrorKind,
    message: string,
    public status: number | null = null,
    public errors: string[] = [],
  ) {
    super(message);
  }
  /** The request may or may not have been executed by LZT. */
  get ambiguous(): boolean {
    return this.kind === "timeout" || this.kind === "network" || this.kind === "parse" ||
      (this.kind === "http" && (this.status ?? 0) >= 500);
  }
  has(text: string): boolean {
    return this.errors.some((e) => e.toLowerCase().includes(text.toLowerCase()));
  }
}

export type Bucket = "search" | "general";
const LIMITS: Record<Bucket, number> = { search: 18, general: 100 };

const BASE = (Deno.env.get("LZT_API_BASE") ?? "https://prod-api.lzt.market").replace(/\/+$/, "");

const SECRET_KEYS = /^(loginData|emailLoginData|login|password|raw|encodedRaw|encodedPassword|oldPassword|encodedOldPassword|temp_email|maFile|shared_secret|identity_secret|revocation_code|codeData|codes|copyFormatData)$/i;

/** Removes credentials before anything is logged. */
export function scrub(v: unknown, depth = 0): unknown {
  if (depth > 6 || v == null) return v;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => scrub(x, depth + 1));
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[скрыто]" : scrub(x, depth + 1);
    }
    return out;
  }
  return v;
}

async function logError(method: string, path: string, e: LztError, body: string | null, orderId?: string) {
  try {
    let safe = body;
    if (body) {
      try { safe = JSON.stringify(scrub(JSON.parse(body))); } catch { /* not json */ }
    }
    await db().from("lzt_api_errors").insert({
      method,
      endpoint: path.replace(/oauth_token=[^&]+/, "oauth_token=***"),
      http_status: e.status,
      error_kind: e.kind,
      message: (e.errors.length ? e.errors.join("; ") : e.message).slice(0, 1000),
      response_body: safe ? safe.slice(0, 4000) : null,
      order_id: orderId ?? null,
    });
  } catch (err) {
    console.error("failed to log LZT error", err);
  }
}

async function takeToken(bucket: Bucket, waitMs: number): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  while (true) {
    const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `lzt:${bucket}`, p_limit: LIMITS[bucket], p_window_seconds: 60 });
    if (ok) return true;
    if (Date.now() + 1000 > deadline) return false;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  query?: URLSearchParams | Record<string, string | number | boolean | undefined>;
  body?: Record<string, unknown>;
  bucket?: Bucket;
  timeoutMs?: number;
  waitForSlotMs?: number;
  orderId?: string;
  logErrors?: boolean;
}

// ------------------------------------------------- circuit breaker
//
// When LZT hangs, every request would wait for the full timeout and every
// screen of the app would stall. After a timeout, network error or 5xx the
// breaker opens for BREAKER_MS: reads then fail at once (and callers serve
// cached data), instead of each one waiting. The state is shared between
// function instances through lzt_cache. Requests tied to an order (purchase
// and its reconciliation) and non-GET requests always go through.

const BREAKER_KEY = "lzt:breaker";
const BREAKER_MS = Number(Deno.env.get("LZT_BREAKER_MS") ?? 30_000);
let breakerUntil = 0;
let breakerCheckedAt = 0;

async function breakerOpen(): Promise<boolean> {
  const now = Date.now();
  if (breakerUntil > now) return true;
  if (now - breakerCheckedAt < 2_000) return false;
  breakerCheckedAt = now;
  const { data } = await db().from("lzt_cache").select("expires_at").eq("key", BREAKER_KEY).maybeSingle<{ expires_at: string }>();
  breakerUntil = data ? new Date(data.expires_at).getTime() : 0;
  return breakerUntil > now;
}

async function tripBreaker() {
  breakerUntil = Date.now() + BREAKER_MS;
  try {
    await db().from("lzt_cache").upsert({ key: BREAKER_KEY, payload: {}, expires_at: new Date(breakerUntil).toISOString() });
  } catch { /* best effort */ }
}

async function resetBreaker() {
  if (breakerUntil === 0) return;
  breakerUntil = 0;
  try { await db().from("lzt_cache").delete().eq("key", BREAKER_KEY); } catch { /* best effort */ }
}

export async function lzt<T = Record<string, unknown>>(path: string, opts: RequestOptions = {}): Promise<T> {
  const token = Deno.env.get("LZT_API_TOKEN");
  if (!token) throw new LztError("config", "LZT_API_TOKEN не задан");
  const method = opts.method ?? "GET";
  const bucket = opts.bucket ?? "general";
  const guarded = method === "GET" && !opts.orderId;

  if (guarded && await breakerOpen()) {
    throw new LztError("unavailable", "LZT.Market сейчас не отвечает");
  }

  if (!(await takeToken(bucket, opts.waitForSlotMs ?? 0))) {
    throw new LztError("rate_limited", "Превышен лимит запросов к LZT.Market (локальный)");
  }

  const qs = opts.query instanceof URLSearchParams ? opts.query : new URLSearchParams(
    Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]),
  );
  const url = `${BASE}${path}${qs.toString() ? `?${qs}` : ""}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? (method === "GET" ? 10_000 : 15_000));
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Accept-Language": "ru",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    clearTimeout(timer);
    const err = (e as Error).name === "AbortError"
      ? new LztError("timeout", "LZT.Market не ответил вовремя")
      : new LztError("network", `Сеть недоступна: ${(e as Error).message}`);
    await tripBreaker();
    if (opts.logErrors !== false) await logError(method, path, err, null, opts.orderId);
    throw err;
  }

  let text = "";
  try {
    text = await res.text();
  } catch (e) {
    clearTimeout(timer);
    const err = new LztError((e as Error).name === "AbortError" ? "timeout" : "network", "Ответ LZT.Market оборвался", res.status);
    await tripBreaker();
    if (opts.logErrors !== false) await logError(method, path, err, null, opts.orderId);
    throw err;
  }
  clearTimeout(timer);

  let data: Record<string, unknown> | null = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }

  if (!res.ok || data === null || Array.isArray((data as { errors?: unknown }).errors)) {
    const errors = Array.isArray(data?.errors) ? (data!.errors as unknown[]).map(String) : [];
    let err: LztError;
    if (res.status === 429) err = new LztError("rate_limited", "LZT.Market: слишком много запросов", 429, errors);
    else if (data === null && res.ok) err = new LztError("parse", "LZT.Market вернул не JSON", res.status);
    else err = new LztError("http", errors[0] ?? `LZT.Market HTTP ${res.status}`, res.status, errors);
    if (res.status >= 500) await tripBreaker();
    // retry_request is an expected transient state during purchase; logging every one is noise.
    if (opts.logErrors !== false && !err.has("retry_request")) await logError(method, path, err, text, opts.orderId);
    throw err;
  }
  await resetBreaker();
  return data as T;
}

// ------------------------------------------------------- diagnostics

/**
 * Times two raw requests to LZT from this function's network: one with a
 * wrong token (reaches LZT's application, answers 401 at once if LZT is up)
 * and one with ours. Tells "LZT/network down" apart from "our token hangs".
 * Bypasses the breaker and the rate limiter; never logs the token.
 */
export async function lztDiagnose() {
  const probe = async (label: string, token: string) => {
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const res = await fetch(`${BASE}/me`, { signal: ctrl.signal, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
      const text = await res.text();
      let detail = "";
      try {
        const j = JSON.parse(text);
        detail = Array.isArray(j.errors) ? String(j.errors[0]).slice(0, 160) : j.user ? "профиль получен" : "";
      } catch { detail = text.slice(0, 80).replace(/\s+/g, " "); }
      return { label, ok: res.ok, status: res.status, ms: Date.now() - t0, detail };
    } catch (e) {
      return { label, ok: false, status: null, ms: Date.now() - t0, detail: (e as Error).name === "AbortError" ? "нет ответа 20 секунд" : (e as Error).message.slice(0, 160) };
    } finally {
      clearTimeout(timer);
    }
  };
  const token = Deno.env.get("LZT_API_TOKEN") ?? "";
  const results = [await probe("Без токена магазина", "invalid-token"), token ? await probe("С токеном магазина", token) : { label: "С токеном магазина", ok: false, status: null, ms: 0, detail: "LZT_API_TOKEN не задан" }];
  console.log("lzt diagnose", JSON.stringify(results));
  if (results[1].ok) await resetBreaker();
  return { base: BASE, results };
}

// ------------------------------------------------------------ cache

interface CacheRow { payload: unknown; expires_at: string }

/**
 * Read-through cache in Postgres. On an LZT failure (rate limit, outage) a
 * stale entry up to `staleSeconds` old is served instead, marked as stale.
 */
export async function cached<T>(
  key: string,
  ttlSeconds: number,
  staleSeconds: number,
  fetcher: () => Promise<T>,
  force = false,
  swrSeconds = 0,
): Promise<{ data: T; stale: boolean; cachedAt: string | null }> {
  const { data: row } = await db().from("lzt_cache").select("payload, expires_at").eq("key", key).maybeSingle<CacheRow>();
  const now = Date.now();
  if (!force && row && new Date(row.expires_at).getTime() > now) {
    return { data: row.payload as T, stale: false, cachedAt: row.expires_at };
  }
  const refresh = async () => {
    const fresh = await fetcher();
    await db().from("lzt_cache").upsert({
      key,
      payload: fresh as unknown as Record<string, unknown>,
      expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
    });
    return fresh;
  };
  // Stale-while-revalidate: a recently expired entry is answered at once and
  // refreshed in the background, so the buyer never waits for LZT here.
  if (!force && row && swrSeconds > 0 && new Date(row.expires_at).getTime() + swrSeconds * 1000 > now) {
    background(refresh().catch(() => {}));
    return { data: row.payload as T, stale: false, cachedAt: row.expires_at };
  }
  try {
    const fresh = await refresh();
    return { data: fresh, stale: false, cachedAt: null };
  } catch (e) {
    if (row && e instanceof LztError && new Date(row.expires_at).getTime() + staleSeconds * 1000 > now) {
      return { data: row.payload as T, stale: true, cachedAt: row.expires_at };
    }
    throw e;
  }
}

/** Converts LZT failures into user-facing HTTP errors for read endpoints. */
export function asHttp(e: unknown): never {
  if (e instanceof LztError) {
    if (e.kind === "unavailable" || e.kind === "timeout") {
      throw new HttpError(503, "lzt_down", "Каталог временно недоступен, попробуйте через минуту");
    }
    if (e.kind === "rate_limited") throw new HttpError(503, "busy", "Слишком много запросов, повторите через несколько секунд");
    if (e.kind === "config") throw new HttpError(503, "not_configured", "Магазин временно недоступен");
    if (e.kind === "http" && e.status === 404) throw new HttpError(404, "not_found", "Предложение не найдено или снято с продажи");
    if (e.kind === "http" && e.status === 401) throw new HttpError(503, "lzt_auth", "Магазин временно недоступен");
    throw new HttpError(502, "upstream", "Каталог временно недоступен, попробуйте позже");
  }
  throw e;
}

// ------------------------------------------------- our LZT profile

export interface LztProfile {
  user_id: number;
  username: string;
  balance: string;
  hold: string;
  currency: string;
}

export async function lztProfile(force = false): Promise<LztProfile> {
  return (await lztProfileState(force)).profile;
}

/** The profile plus whether it is a fallback copy because LZT did not answer. */
export async function lztProfileState(force = false): Promise<{ profile: LztProfile; stale: boolean; cachedAt: string | null }> {
  const key = "lzt:me";
  // force: ask LZT now, but keep the last known profile to fall back on.
  const { data, stale, cachedAt } = await cached(key, 600, 86400, async () => {
    const r = await lzt<{ user: Record<string, unknown> }>("/me");
    const u = r.user ?? {};
    return {
      user_id: Number(u.user_id),
      username: String(u.username ?? ""),
      balance: String(u.balance ?? ""),
      hold: String(u.hold ?? ""),
      currency: String(u.currency ?? "").toLowerCase(),
    } satisfies LztProfile;
  }, force);
  return { profile: data, stale, cachedAt };
}

/** Keeps the function alive for work that finishes after the response. */
export function background(p: Promise<unknown>) {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p);
}
