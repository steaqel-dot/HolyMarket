// SMS activations via SMS4You: catalog, prices, orders, webhooks, admin.
//
// Stage 1 (technical integration): sales to buyers are OFF. There is no buyer
// route; admins place test orders paid from the SMS4You balance (mode 'test'),
// and the database refuses any buyer charge while sms.config.sales_enabled is
// false (hm_sms_order_create).

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import { normalizeRule, type PricingRule, priceFor, validateRule } from "./pricing.ts";
import type { AppUser } from "./auth.ts";
import { parseMessages, type SmsActivation, SmsError, s4y, smsConfigured, verifySignature } from "./sms4you.ts";

const PROVIDER = "sms4you";
const ACTIVE = ["creating", "waiting", "received", "retrying_sms"];
const SMS_DEFAULT_RULE: PricingRule = { markup_percent: 30, min_markup: 0.05, max_markup: 5 };

export function webhookUrl(): string {
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  return `${base}/functions/v1/api/webhooks/sms4you`;
}

async function smsRule(): Promise<PricingRule> {
  return normalizeRule((await getSetting("sms.pricing")) ?? SMS_DEFAULT_RULE);
}

async function salesEnabled(): Promise<boolean> {
  const c = await getSetting<{ sales_enabled?: boolean }>("sms.config");
  return c?.sales_enabled === true;
}

/** SMS4You failures as user-facing errors. */
function asHttp(e: unknown): never {
  if (e instanceof SmsError) {
    if (e.kind === "config") throw new HttpError(503, "not_configured", "SMS4You не подключён: нет токена");
    if (e.kind === "rate_limited") throw new HttpError(503, "busy", "SMS4You: слишком много запросов, повторите через минуту");
    if (e.kind === "http" && e.status === 401) throw new HttpError(503, "sms_auth", "Токен SMS4You недействителен");
    if (e.kind === "http" && e.status && e.status < 500) throw new HttpError(409, e.code ?? "sms_rejected", `SMS4You: ${e.message}`);
    throw new HttpError(502, "upstream", "SMS4You временно недоступен, попробуйте позже");
  }
  throw e;
}

// ------------------------------------------------------------ account

export async function account() {
  const r = await s4y<{ data: Record<string, unknown> }>("/me");
  const d = r.data ?? {};
  return {
    name: String(d.name ?? ""),
    balance: Number(d.balance ?? 0),
    currency: String(d.currency ?? "USD"),
    discountPercent: Number(d.discount_percent ?? 0),
    limits: d.purchase_limits ?? null,
  };
}

export async function diagnose() {
  const t0 = Date.now();
  try {
    const me = await account();
    return { ok: true, ms: Date.now() - t0, detail: `аккаунт ${me.name || "—"}, баланс $${me.balance.toFixed(4)}` };
  } catch (e) {
    const err = e as SmsError;
    return { ok: false, ms: Date.now() - t0, status: err.status ?? null, detail: err.message };
  }
}

export async function overview() {
  const day = new Date(Date.now() - 86400_000).toISOString();
  const [acc, active, orders24, errors24, lastHook, catalog] = await Promise.all([
    smsConfigured() ? account().catch((e) => e as Error) : Promise.resolve(new Error("Секрет SMS4YOU_API_TOKEN не задан")),
    db().from("sms_orders").select("id", { count: "exact", head: true }).in("status", ACTIVE),
    db().from("sms_orders").select("id", { count: "exact", head: true }).gte("created_at", day),
    db().from("sms_api_errors").select("id", { count: "exact", head: true }).gte("created_at", day),
    db().from("sms_webhook_deliveries").select("event,status,received_at,error").order("received_at", { ascending: false }).limit(1).maybeSingle(),
    db().from("sms_services").select("service_id", { count: "exact", head: true }).eq("provider", PROVIDER),
  ]);
  return {
    configured: smsConfigured(),
    webhookSecretSet: !!Deno.env.get("SMS4YOU_WEBHOOK_SECRET"),
    webhookUrl: webhookUrl(),
    salesEnabled: await salesEnabled(),
    account: acc instanceof Error ? null : acc,
    accountError: acc instanceof Error ? acc.message : null,
    activeOrders: active.count ?? 0,
    orders24h: orders24.count ?? 0,
    errors24h: errors24.count ?? 0,
    lastWebhook: lastHook.data ?? null,
    catalogServices: catalog.count ?? 0,
  };
}

// ------------------------------------------------------------ catalog

async function fetchAll(path: string, query: Record<string, string | number>) {
  const out: Record<string, unknown>[] = [];
  for (let page = 1; page <= 30; page++) {
    const r = await s4y<{ data: Record<string, unknown>[]; meta?: { last_page?: number } }>(path, { query: { ...query, per_page: 200, page } });
    out.push(...(r.data ?? []));
    if (!r.meta?.last_page || page >= r.meta.last_page) break;
  }
  return out;
}

/** Loads countries and SMS services from SMS4You; keeps the admin's disabled flags. */
export async function syncCatalog() {
  try {
    const [countries, services] = await Promise.all([fetchAll("/countries", {}), fetchAll("/services", { type: "sms" })]);
    const now = new Date().toISOString();
    const cRows = countries.filter((c) => Number.isInteger(Number(c.id))).map((c) => ({
      provider: PROVIDER, country_id: Number(c.id), name: String(c.name ?? c.slug ?? c.id), slug: c.slug ?? null,
      iso2: c.iso_2 ?? null, phone_code: c.phone_code ?? null, updated_at: now,
    }));
    const sRows = services.filter((s) => Number.isInteger(Number(s.id))).map((s) => ({
      provider: PROVIDER, service_id: Number(s.id), name: String(s.name ?? s.ident ?? s.id), ident: s.ident ?? null,
      slug: s.slug ?? null, updated_at: now,
    }));
    for (let i = 0; i < cRows.length; i += 500) {
      const { error } = await db().from("sms_countries").upsert(cRows.slice(i, i + 500), { onConflict: "provider,country_id" });
      if (error) throw error;
    }
    for (let i = 0; i < sRows.length; i += 500) {
      const { error } = await db().from("sms_services").upsert(sRows.slice(i, i + 500), { onConflict: "provider,service_id" });
      if (error) throw error;
    }
    return { countries: cRows.length, services: sRows.length };
  } catch (e) {
    asHttp(e);
  }
}

export async function listServices(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  let req = db().from("sms_services").select("service_id,name,ident,disabled").eq("provider", PROVIDER).order("name").limit(60);
  if (q) req = req.ilike("name", `%${q.replace(/[%_]/g, "")}%`);
  if (url.searchParams.get("disabled") === "1") req = req.eq("disabled", true);
  const { data, error } = await req;
  if (error) throw error;
  return { services: data };
}

export async function listCountries(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 60);
  let req = db().from("sms_countries").select("country_id,name,iso2,phone_code,disabled").eq("provider", PROVIDER).order("name").limit(300);
  if (q) req = req.ilike("name", `%${q.replace(/[%_]/g, "")}%`);
  if (url.searchParams.get("disabled") === "1") req = req.eq("disabled", true);
  const { data, error } = await req;
  if (error) throw error;
  return { countries: data };
}

export async function setDisabled(kind: "service" | "country", id: number, req: Request, admin: AppUser) {
  const b = await readJson<{ disabled?: unknown }>(req);
  const disabled = b.disabled === true;
  const table = kind === "service" ? "sms_services" : "sms_countries";
  const col = kind === "service" ? "service_id" : "country_id";
  const { data, error } = await db().from(table).update({ disabled, updated_at: new Date().toISOString() })
    .eq("provider", PROVIDER).eq(col, id).select(col).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Нет в каталоге — обновите каталог");
  console.log(`sms ${kind} ${id} disabled=${disabled} by ${admin.telegram_id}`);
  return { id, disabled };
}

// ------------------------------------------------------------- prices

interface Tier { price: number; priceRaw: string; count: number }
interface CountryQuote { countryId: number; country: string; phoneCode: string | null; total: number; tiers: Tier[] }

function parseTiers(prices: unknown): Tier[] {
  return (Array.isArray(prices) ? prices : [])
    .map((p) => ({ priceRaw: String((p as { price?: unknown }).price ?? ""), count: Number((p as { count?: unknown }).count ?? 0) }))
    .map((p) => ({ ...p, price: Number(p.priceRaw) }))
    .filter((p) => Number.isFinite(p.price) && p.price > 0)
    .sort((a, b) => a.price - b.price);
}

/** GET /prices?service_id=… → offers per country (the supplier's own prices, before our markup). */
async function servicePrices(serviceId: number): Promise<CountryQuote[]> {
  const r = await s4y<{ data: Record<string, unknown>[] }>("/prices", { query: { service_id: serviceId } });
  return (r.data ?? []).map((row) => {
    const c = (row.country ?? {}) as { id?: unknown; name?: unknown; phone_code?: unknown };
    return {
      countryId: Number(c.id),
      country: String(c.name ?? ""),
      phoneCode: c.phone_code == null ? null : String(c.phone_code),
      total: Number(row.total_count ?? 0),
      tiers: parseTiers(row.prices),
    };
  }).filter((q) => Number.isInteger(q.countryId));
}

const cheapest = (q: CountryQuote) => q.tiers.find((t) => t.count > 0) ?? null;

export async function prices(url: URL) {
  const serviceId = intParam(url.searchParams.get("service"), { min: 1 });
  if (!serviceId) throw new HttpError(400, "bad_param", "Не выбран сервис");
  const rule = await smsRule();
  let quotes: CountryQuote[];
  try { quotes = await servicePrices(serviceId); } catch (e) { asHttp(e); }
  const { data: disabledRows } = await db().from("sms_countries").select("country_id").eq("provider", PROVIDER).eq("disabled", true);
  const disabled = new Set((disabledRows ?? []).map((r) => Number(r.country_id)));
  const { data: svc } = await db().from("sms_services").select("name,disabled").eq("provider", PROVIDER).eq("service_id", serviceId).maybeSingle();
  const rows = quotes.map((q) => {
    const t = cheapest(q);
    return {
      countryId: q.countryId, country: q.country, phoneCode: q.phoneCode, inStock: q.total,
      cost: t ? t.price : null, costRaw: t?.priceRaw ?? null, price: t ? priceFor(t.price, rule) : null,
      tiers: q.tiers.slice(0, 5).map((x) => ({ cost: x.price, count: x.count })),
      disabled: disabled.has(q.countryId),
    };
  }).sort((a, b) => (a.cost ?? 1e9) - (b.cost ?? 1e9));
  return { service: { id: serviceId, name: svc?.name ?? null, disabled: !!svc?.disabled }, rule, rows };
}

// ------------------------------------------------------------- orders

interface OrderRow {
  id: string; user_id: string; mode: string; status: string; activation_id: string | null;
  service_id: number; country_id: number; cost_usd: number; created_at: string; updated_at: string;
}

async function getOrder(id: string): Promise<OrderRow> {
  const { data, error } = await db().from("sms_orders")
    .select("id,user_id,mode,status,activation_id,service_id,country_id,cost_usd,created_at,updated_at").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Заказ не найден");
  return data as OrderRow;
}

async function applyActivation(orderId: string, a: SmsActivation) {
  return await rpc("hm_sms_order_sync", {
    p_order_id: orderId,
    p_activation_id: a.id ?? null,
    p_provider_status: a.status ?? null,
    p_phone: a.phone_number ?? null,
    p_supplier_cost: a.cost != null && Number.isFinite(Number(a.cost)) ? Number(a.cost) : null,
    p_can_retry: typeof a.can_retry_sms === "boolean" ? a.can_retry_sms : null,
    p_expires_at: a.expires_at ?? null,
    p_cancel_at: a.cancel_available_at ?? null,
    p_verification_type: a.verification_type ?? null,
  });
}

async function storeMessages(orderId: string, raw: unknown, source: "poll" | "webhook") {
  let added = 0;
  for (const m of parseMessages(raw)) {
    const ok = await rpc<boolean>("hm_sms_add_message", {
      p_order_id: orderId, p_message_id: m.id, p_code: m.code, p_text: m.text, p_sender: m.sender,
      p_received_at: m.received_at, p_source: source,
    });
    if (ok) added++;
  }
  return added;
}

/**
 * Admin test order. The supplier price is checked live on the server; the
 * order row exists before SMS4You is called, so a lost response can be
 * matched to the activation later instead of buying twice.
 */
export async function createTestOrder(req: Request, admin: AppUser) {
  const b = await readJson<{ serviceId?: unknown; countryId?: unknown; expectedCost?: unknown; idempotencyKey?: unknown }>(req);
  const serviceId = Number(b.serviceId), countryId = Number(b.countryId), expected = Number(b.expectedCost);
  const key = String(b.idempotencyKey ?? "");
  if (!Number.isSafeInteger(serviceId) || !Number.isSafeInteger(countryId) || serviceId <= 0 || countryId <= 0) {
    throw new HttpError(400, "bad_request", "Некорректный сервис или страна");
  }
  if (!(expected > 0)) throw new HttpError(400, "bad_request", "Некорректная цена");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, "bad_request", "Некорректный ключ запроса");

  const existing = await db().from("sms_orders").select("id,status").eq("user_id", admin.id).eq("idempotency_key", key).maybeSingle();
  if (existing.data) return { orderId: existing.data.id, status: existing.data.status };

  let quotes: CountryQuote[];
  try { quotes = await servicePrices(serviceId); } catch (e) { asHttp(e); }
  const q = quotes.find((x) => x.countryId === countryId);
  const tier = q ? cheapest(q) : null;
  if (!q || !tier) throw new HttpError(409, "no_numbers", "Номеров для этой страны сейчас нет");
  if (tier.price > expected + 1e-9) {
    throw new HttpError(409, "price_changed", `Цена изменилась: $${tier.priceRaw}`, { cost: tier.price });
  }
  const rule = await smsRule();
  const { data: names } = await db().from("sms_services").select("name").eq("provider", PROVIDER).eq("service_id", serviceId).maybeSingle();

  let created: { order_id: string; status: string; created: boolean };
  try {
    created = await rpc("hm_sms_order_create", {
      p_user_id: admin.id, p_idempotency_key: key, p_mode: "test",
      p_service_id: serviceId, p_country_id: countryId, p_service_name: names?.name ?? `#${serviceId}`, p_country_name: q.country,
      p_cost: tier.price, p_price: priceFor(tier.price, rule), p_pricing_rule: rule,
    });
  } catch (e) {
    const c = dbErrorCode(e);
    if (c === "disabled") throw new HttpError(409, "disabled", "Сервис или страна отключены в админке");
    throw e;
  }
  const orderId = created.order_id;
  // Only the request that inserted the order buys the number: a parallel
  // retry with the same key gets the same order back and must not buy again.
  if (!created.created || created.status !== "creating") return { orderId, status: created.status };
  await buy(orderId, serviceId, countryId, tier.priceRaw);
  const o = await getOrder(orderId);
  return { orderId, status: o.status };
}

async function buy(orderId: string, serviceId: number, countryId: number, priceRaw: string) {
  try {
    const r = await s4y<{ data: SmsActivation }>("/activations", {
      method: "POST", orderId, body: { service_id: serviceId, country_id: countryId, price: priceRaw },
    });
    await applyActivation(orderId, r.data);
  } catch (e) {
    if (e instanceof SmsError && !e.ambiguous) {
      await rpc("hm_sms_order_refund", { p_order_id: orderId, p_status: "failed", p_code: e.code ?? e.kind, p_message: e.message.slice(0, 500) });
      return;
    }
    // Unknown outcome: the number may have been bought. Reconciliation looks
    // the activation up in GET /activations before giving up.
    await rpc("hm_sms_log", { p_order_id: orderId, p_kind: "error", p_status: "creating", p_note: `Ответ SMS4You потерян: ${(e as Error).message}` });
  }
}

/** For an order stuck in `creating`: find its activation among the latest ones. */
async function recoverCreating(o: OrderRow) {
  const r = await s4y<{ data: SmsActivation[] }>("/activations", { orderId: o.id });
  const since = new Date(o.created_at).getTime() - 10_000;
  const { data: linked } = await db().from("sms_orders").select("activation_id").eq("provider", PROVIDER).not("activation_id", "is", null)
    .gte("created_at", new Date(since - 3600_000).toISOString());
  const taken = new Set((linked ?? []).map((x) => x.activation_id));
  const match = (r.data ?? []).find((a) =>
    !taken.has(a.id) && Number(a.service?.id) === o.service_id && Number(a.country?.id) === o.country_id &&
    a.created_at != null && new Date(a.created_at).getTime() >= since
  );
  if (match) {
    await applyActivation(o.id, match);
    return true;
  }
  if (Date.now() - new Date(o.created_at).getTime() > 5 * 60_000) {
    await rpc("hm_sms_order_refund", { p_order_id: o.id, p_status: "failed", p_code: "not_created", p_message: "SMS4You не создал активацию" });
  }
  return false;
}

export async function refreshOrder(id: string) {
  const o = await getOrder(id);
  try {
    if (!o.activation_id) {
      if (o.status === "creating") await recoverCreating(o);
    } else {
      const a = await s4y<{ data: SmsActivation }>(`/activations/${encodeURIComponent(o.activation_id)}`, { orderId: o.id });
      await applyActivation(o.id, a.data);
      const msgs = await s4y(`/activations/${encodeURIComponent(o.activation_id)}/messages`, { orderId: o.id });
      await storeMessages(o.id, msgs, "poll");
    }
  } catch (e) {
    asHttp(e);
  }
  return await orderDetail(id);
}

const ACTIONS: Record<string, string> = { cancel: "cancel", complete: "complete", "retry-sms": "retry-sms" };
const ACTION_LABEL: Record<string, string> = { cancel: "Отмена", complete: "Завершение", "retry-sms": "Повторное SMS" };

export async function orderAction(id: string, action: string, admin: AppUser) {
  if (!ACTIONS[action]) throw new HttpError(400, "bad_action", "Неизвестное действие");
  const o = await getOrder(id);
  if (!o.activation_id) throw new HttpError(409, "no_activation", "У заказа ещё нет активации");
  try {
    const r = await s4y<{ data: SmsActivation }>(`/activations/${encodeURIComponent(o.activation_id)}/${ACTIONS[action]}`, {
      method: "POST", orderId: o.id, quietCodes: ["cancel_too_early"],
    });
    await rpc("hm_sms_log", { p_order_id: o.id, p_kind: "action", p_status: null, p_note: `${ACTION_LABEL[action]} (админ ${admin.telegram_id})` });
    await applyActivation(o.id, r.data);
  } catch (e) {
    if (e instanceof SmsError && e.code === "cancel_too_early") {
      throw new HttpError(409, "cancel_too_early", "Отменить можно не раньше чем через 2–5 минут после покупки номера");
    }
    asHttp(e);
  }
  return await orderDetail(id);
}

export async function listOrders(url: URL) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 10000 }) ?? 1;
  const PAGE = 30;
  let q = db().from("sms_orders")
    .select("id,mode,status,service_name,country_name,phone_number,cost_usd,price_usd,charged,created_at,error_message", { count: "exact" })
    .order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  const status = url.searchParams.get("status");
  if (status === "active") q = q.in("status", ACTIVE);
  else if (status) q = q.eq("status", status);
  const { data, error, count } = await q;
  if (error) throw error;
  return { orders: data, page, hasNextPage: (count ?? 0) > page * PAGE, total: count };
}

export async function orderDetail(id: string) {
  const { data: o, error } = await db().from("sms_orders").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  const [{ data: messages }, { data: events }, { data: errors }] = await Promise.all([
    db().from("sms_messages").select("provider_message_id,code,text,sender,received_at,source").eq("order_id", id).order("id"),
    db().from("sms_order_events").select("kind,status,note,created_at").eq("order_id", id).order("id"),
    db().from("sms_api_errors").select("endpoint,http_status,error_kind,error_code,message,created_at").eq("order_id", id).order("id"),
  ]);
  delete (o as Record<string, unknown>).idempotency_key;
  return { order: o, messages, events, errors };
}

/** Cron: drives orders the webhook may have missed. */
export async function reconcileSms(limit = 10) {
  if (!smsConfigured()) return { checked: 0 };
  const stale = new Date(Date.now() - 45_000).toISOString();
  const { data } = await db().from("sms_orders").select("id").in("status", ACTIVE).lt("updated_at", stale)
    .order("updated_at", { ascending: true }).limit(limit);
  let checked = 0;
  for (const row of data ?? []) {
    try {
      await refreshOrder(row.id);
      checked++;
    } catch (e) {
      console.error("sms reconcile", row.id, (e as Error).message);
      // touch so one broken order does not starve the rest
      await db().from("sms_orders").update({ updated_at: new Date().toISOString() }).eq("id", row.id);
    }
  }
  return { checked };
}

export async function listErrors(url: URL) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 10000 }) ?? 1;
  const { data, error } = await db().from("sms_api_errors")
    .select("id,method,endpoint,http_status,error_kind,error_code,message,order_id,created_at")
    .order("id", { ascending: false }).range((page - 1) * 50, page * 50 - 1);
  if (error) throw error;
  return { errors: data, page };
}

export async function listWebhooks() {
  const { data, error } = await db().from("sms_webhook_deliveries")
    .select("delivery_id,event,status,error,attempts,received_at,processed_at").order("received_at", { ascending: false }).limit(30);
  if (error) throw error;
  return { deliveries: data };
}

// ----------------------------------------------------------- settings

export async function getSettings() {
  return { pricing: await smsRule(), salesEnabled: await salesEnabled() };
}

export async function putSettings(req: Request, admin: AppUser) {
  const b = await readJson<{ pricing?: unknown }>(req);
  if (b.pricing === undefined) throw new HttpError(400, "bad_request", "Нет настроек");
  const rule = normalizeRule(b.pricing);
  const err = validateRule(rule);
  if (err) throw new HttpError(400, "bad_pricing", err);
  const { error } = await db().from("app_settings").upsert({
    key: "sms.pricing", value: rule, updated_at: new Date().toISOString(), updated_by: admin.telegram_id,
  });
  if (error) throw error;
  return await getSettings();
}

// ------------------------------------------------------------ webhook

/**
 * POST /webhooks/sms4you. Authenticated only by the HMAC signature of the raw
 * body. Each delivery id is processed once; a failure answers 500 so SMS4You
 * retries with the same id.
 */
export async function webhook(req: Request): Promise<{ status: number; body: Record<string, unknown> }> {
  const secret = Deno.env.get("SMS4YOU_WEBHOOK_SECRET") ?? "";
  const raw = await req.text();
  if (!secret) return { status: 503, body: { error: "webhook_not_configured" } };
  if (raw.length > 256_000) return { status: 413, body: { error: "too_large" } };
  if (!(await verifySignature(raw, req.headers.get("x-sms4you-signature"), secret))) {
    return { status: 401, body: { error: "bad_signature" } };
  }
  let payload: { id?: string; type?: string; data?: Record<string, unknown> };
  try { payload = JSON.parse(raw); } catch { return { status: 400, body: { error: "bad_json" } }; }
  const event = String(payload.type ?? req.headers.get("x-sms4you-event") ?? "");
  const deliveryId = String(req.headers.get("x-sms4you-delivery") ?? payload.id ?? "");
  if (!deliveryId || deliveryId.length > 100) return { status: 400, body: { error: "no_delivery_id" } };

  const state = await rpc<string>("hm_sms_webhook_begin", { p_delivery_id: deliveryId, p_event: event.slice(0, 80), p_payload: payload });
  if (state === "duplicate") return { status: 200, body: { ok: true, duplicate: true } };

  try {
    const act = (payload.data?.activation ?? null) as (SmsActivation & { status?: string }) | null;
    if (event !== "activation.sms.received" && event !== "activation.status.changed") {
      await rpc("hm_sms_webhook_finish", { p_delivery_id: deliveryId, p_status: "ignored", p_error: null });
      return { status: 200, body: { ok: true, ignored: event } };
    }
    if (!act?.id) throw new Error("no activation id");
    const { data: order } = await db().from("sms_orders").select("id").eq("provider", PROVIDER).eq("activation_id", String(act.id)).maybeSingle();
    if (!order) {
      // An activation bought outside this shop (e.g. on the SMS4You site).
      await rpc("hm_sms_webhook_finish", { p_delivery_id: deliveryId, p_status: "ignored", p_error: "unknown activation" });
      return { status: 200, body: { ok: true, ignored: "unknown_activation" } };
    }
    if (event === "activation.sms.received") {
      const s = (payload.data?.sms ?? {}) as Record<string, unknown>;
      await storeMessages(order.id, [{
        id: s.id, code: s.code, text: s.text, sender: s.sender, received_at: s.received_at,
      }], "webhook");
    }
    await applyActivation(order.id, act);
    await rpc("hm_sms_webhook_finish", { p_delivery_id: deliveryId, p_status: "processed", p_error: null });
    return { status: 200, body: { ok: true } };
  } catch (e) {
    console.error("sms webhook", deliveryId, e);
    await rpc("hm_sms_webhook_finish", { p_delivery_id: deliveryId, p_status: "failed", p_error: (e as Error).message }).catch(() => {});
    return { status: 500, body: { error: "processing_failed" } };
  }
}
