// Server-side client for the SMS4You API v1 (https://docs.sms4you.org).
// The token lives only in the SMS4YOU_API_TOKEN secret of the Edge Function
// and is sent as `Authorization: Bearer`, never in a URL.
//
// Money in SMS4You responses is a USD decimal string with 4 fraction digits.
// Errors come as { error: { code, message, details? } } or, for validation
// and auth, as { message, errors? }.

import { db, rpc } from "./db.ts";

export type SmsErrorKind = "timeout" | "network" | "http" | "parse" | "config" | "rate_limited";

export class SmsError extends Error {
  constructor(
    public kind: SmsErrorKind,
    message: string,
    public status: number | null = null,
    public code: string | null = null,
    public details: unknown = null,
  ) {
    super(message);
  }
  /** The request may or may not have been executed by SMS4You. */
  get ambiguous(): boolean {
    return this.kind === "timeout" || this.kind === "network" || this.kind === "parse" ||
      (this.kind === "http" && (this.status ?? 0) >= 500);
  }
}

const BASE = (Deno.env.get("SMS4YOU_API_BASE") ?? "https://api.sms4you.org/api/v1").replace(/\/+$/, "");
// The docs give no number for the per-token limit; stay well below anything plausible.
const LIMIT_PER_MIN = Number(Deno.env.get("SMS4YOU_RATE_LIMIT") ?? 60);

export function smsConfigured(): boolean {
  return !!Deno.env.get("SMS4YOU_API_TOKEN");
}

async function logError(method: string, path: string, e: SmsError, body: string | null, orderId?: string) {
  try {
    await db().from("sms_api_errors").insert({
      method,
      endpoint: path.replace(/api_token=[^&]+/, "api_token=***"),
      http_status: e.status,
      error_kind: e.kind,
      error_code: e.code,
      message: e.message.slice(0, 1000),
      response_body: body ? body.slice(0, 4000) : null,
      order_id: orderId ?? null,
    });
  } catch (err) {
    console.error("failed to log SMS4You error", err);
  }
}

export interface SmsRequest {
  method?: "GET" | "POST";
  query?: Record<string, string | number | undefined>;
  body?: Record<string, unknown>;
  timeoutMs?: number;
  orderId?: string;
  /** Expected business refusals (e.g. cancel_too_early) are not errors of the integration. */
  quietCodes?: string[];
}

export async function s4y<T = Record<string, unknown>>(path: string, opts: SmsRequest = {}): Promise<T> {
  const token = Deno.env.get("SMS4YOU_API_TOKEN");
  const method = opts.method ?? "GET";
  if (!token) throw new SmsError("config", "SMS4YOU_API_TOKEN не задан");

  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: "sms4you", p_limit: LIMIT_PER_MIN, p_window_seconds: 60 });
  if (!ok) throw new SmsError("rate_limited", "Превышен лимит запросов к SMS4You (локальный)");

  const qs = new URLSearchParams(
    Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]),
  );
  const url = `${BASE}${path}${qs.toString() ? `?${qs}` : ""}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? (method === "GET" ? 10_000 : 20_000));

  let res: Response;
  let text = "";
  try {
    res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    text = await res.text();
  } catch (e) {
    const err = (e as Error).name === "AbortError"
      ? new SmsError("timeout", "SMS4You не ответил вовремя")
      : new SmsError("network", `Сеть недоступна: ${(e as Error).message}`);
    await logError(method, path, err, null, opts.orderId);
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }

  if (!res.ok || data === null) {
    const apiErr = (data?.error ?? null) as { code?: string; message?: string; details?: unknown } | null;
    const fieldErrors = data?.errors && typeof data.errors === "object"
      ? Object.values(data.errors as Record<string, string[]>).flat().join("; ")
      : "";
    const message = apiErr?.message ?? (fieldErrors || (data?.message as string | undefined)) ?? `SMS4You HTTP ${res.status}`;
    let err: SmsError;
    if (res.status === 429) err = new SmsError("rate_limited", "SMS4You: слишком много запросов", 429, apiErr?.code ?? "rate_limited");
    else if (data === null && res.ok) err = new SmsError("parse", "SMS4You вернул не JSON", res.status);
    else err = new SmsError("http", String(message), res.status, apiErr?.code ?? null, apiErr?.details ?? (data?.errors ?? null));
    if (!(err.code && opts.quietCodes?.includes(err.code))) await logError(method, path, err, text, opts.orderId);
    throw err;
  }
  return data as T;
}

// ------------------------------------------------------------ types

export interface SmsActivation {
  id: string;
  status: string;
  phone_number?: string;
  service?: { id: number; name: string; ident?: string };
  country?: { id: number; name: string; phone_code?: string | null };
  verification_type?: string;
  cost?: string;
  can_retry_sms?: boolean;
  expires_at?: string | null;
  cancel_available_at?: string | null;
  created_at?: string | null;
}

export interface SmsMessage {
  id: string;
  code: string | null;
  text: string | null;
  sender: string | null;
  received_at: string | null;
}

/**
 * GET /activations/{id}/messages. The published schema leaves the shape of
 * `data` open, so accept a list of messages or an object holding one.
 */
export function parseMessages(raw: unknown): SmsMessage[] {
  const d = (raw as { data?: unknown })?.data ?? raw;
  const list = Array.isArray(d) ? d
    : Array.isArray((d as { messages?: unknown })?.messages) ? (d as { messages: unknown[] }).messages
    : Array.isArray((d as { sms?: unknown })?.sms) ? (d as { sms: unknown[] }).sms
    : [];
  return list.filter((m) => m && typeof m === "object").map((m) => {
    const o = m as Record<string, unknown>;
    const s = (k: string) => (o[k] == null ? null : String(o[k]));
    const received = s("received_at") ?? s("date") ?? s("created_at");
    return {
      id: s("id") ?? `poll:${received ?? ""}:${s("code") ?? ""}:${(s("text") ?? "").slice(0, 40)}`,
      code: s("code"),
      text: s("text") ?? s("message"),
      sender: s("sender") ?? s("from"),
      received_at: received,
    };
  });
}

// ------------------------------------------------------- signature

const enc = new TextEncoder();

/** X-Sms4you-Signature: `sha256=<hex>` HMAC-SHA256 of the raw body with the webhook secret. */
export async function verifySignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(rawBody)));
  const expected = "sha256=" + Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const got = header.trim().toLowerCase();
  if (got.length !== expected.length) return false;
  let r = 0;
  for (let i = 0; i < got.length; i++) r |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return r === 0;
}
