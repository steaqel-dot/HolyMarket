// «Накрутка»: SMM services resold from AutoSMO.
//
// Order flow (states are in the migration):
//   1. The buyer picks a service, a link and a quantity; the price is computed
//      here from the stored catalogue, never taken from the browser.
//   2. hm_smm_order_create debits the balance (the payment) atomically and is
//      idempotent per request key.
//   3. hm_smm_order_claim lets exactly one caller send `add` to AutoSMO.
//   4. A clear refusal refunds in full. A timeout or a lost answer moves the
//      order to review: it is never resent automatically.
//   5. The cron follows placed orders in batches of 100: Completed completes,
//      Partial refunds the undelivered share, Canceled refunds in full.

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import type { AppUser } from "./auth.ts";
import { ceilCents } from "./pricing.ts";
import { notifyAdmins, notifyUser } from "./notify.ts";
import * as smo from "./autosmo.ts";
import { SmoError } from "./autosmo.ts";

export const PLATFORMS = [
  "telegram", "instagram", "tiktok", "youtube", "facebook", "x", "threads", "vk", "max", "whatsapp", "twitch", "kick",
  "spotify", "soundcloud", "rutube", "linkedin", "reddit", "pinterest", "web",
] as const;
export type Platform = typeof PLATFORMS[number];
export const PLATFORM_TITLE: Record<Platform, string> = {
  telegram: "Telegram", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", x: "X (Twitter)",
  threads: "Threads", vk: "ВКонтакте", max: "MAX", whatsapp: "WhatsApp", twitch: "Twitch", kick: "Kick",
  spotify: "Spotify", soundcloud: "SoundCloud", rutube: "Rutube", linkedin: "LinkedIn", reddit: "Reddit",
  pinterest: "Pinterest", web: "Сайты",
};

/** Only services that need nothing but link + quantity are sold. */
const SELLABLE_TYPES = new Set(["default"]);

const SYNC_EVERY_MS = 6 * 3600_000;
const RESERVED_TIMEOUT_MS = 3 * 60_000;
const SENDING_TIMEOUT_MS = 3 * 60_000;
const CHECK_EVERY_MS = 60_000;

// ------------------------------------------------------------ settings

export interface SmmConfig { enabled: boolean; markup_percent: number; min_price: number }

function normConfig(v: unknown): SmmConfig {
  const o = (v ?? {}) as Record<string, unknown>;
  const n = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    enabled: o.enabled === true,
    markup_percent: Math.min(Math.max(n(o.markup_percent, 30), 0), 1000),
    min_price: Math.min(Math.max(n(o.min_price, 0.05), 0.01), 100),
  };
}

export async function getConfig(): Promise<SmmConfig> {
  return normConfig(await getSetting("smm.config"));
}

// ------------------------------------------------------------- pricing

interface ServiceRow {
  service_id: number; name: string; description: string | null; type: string; category: string; platform: string;
  rate: number | string; min_qty: number; max_qty: number; refill: boolean; cancel: boolean; available: boolean;
  hidden: boolean; disabled: boolean; markup_percent: number | string | null; retail_per_1000: number | string | null;
  synced_at: string;
}

const N = (v: number | string | null | undefined) => (v === null || v === undefined ? null : Number(v));

/** Retail price per 1000, USD. */
export function retailPer1000(s: Pick<ServiceRow, "rate" | "markup_percent" | "retail_per_1000">, cfg: SmmConfig): number {
  const fixed = N(s.retail_per_1000);
  if (fixed != null && fixed > 0) return fixed;
  const m = N(s.markup_percent) ?? cfg.markup_percent;
  return Number(s.rate) * (1 + m / 100);
}

export function costFor(s: Pick<ServiceRow, "rate">, qty: number): number {
  return Number(s.rate) * qty / 1000;
}

export function priceFor(s: Pick<ServiceRow, "rate" | "markup_percent" | "retail_per_1000">, qty: number, cfg: SmmConfig): number {
  return Math.max(ceilCents(retailPer1000(s, cfg) * qty / 1000), cfg.min_price);
}

/** Why a service cannot be sold right now, or null. */
function unsellable(s: ServiceRow, cfg: SmmConfig): string | null {
  if (!s.available) return "Услуги больше нет у поставщика";
  if (s.hidden || s.disabled) return "Услуга недоступна";
  if (!(PLATFORMS as readonly string[]).includes(s.platform)) return "Услуга недоступна";
  if (!SELLABLE_TYPES.has(s.type.toLowerCase())) return "Услуга недоступна";
  // Never sell below cost (e.g. a fixed price the supplier has since overtaken).
  if (retailPer1000(s, cfg) < Number(s.rate)) return "Цена услуги обновляется, попробуйте позже";
  return null;
}

// ------------------------------------------------------------- helpers

// Order matters: Threads before Instagram, Rutube before YouTube.
const PLATFORM_RE: [string, RegExp][] = [
  ["telegram", /telegram|телеграм/],
  ["threads", /\bthreads\b/],
  ["instagram", /instagram|инстаграм/],
  ["tiktok", /tik ?tok|тикток/],
  ["rutube", /rutube|рутуб/],
  ["youtube", /youtube|ютуб/],
  ["facebook", /facebook|фейсбук/],
  ["x", /twitter|\(x\)/],
  ["vk", /\bvk\b|vk\.com|вконтакте/],
  ["max", /max\.ru/],
  ["whatsapp", /whatsapp/],
  ["twitch", /twitch/],
  ["kick", /\bkick\b/],
  ["spotify", /spotify/],
  ["soundcloud", /soundcloud/],
  ["linkedin", /linkedin/],
  ["reddit", /reddit/],
  ["pinterest", /pinterest/],
  ["web", /website traffic|ai traffic|linktree/],
];

/** Platform by the supplier category first, the service name only as a fallback. */
export function platformOf(category: string, name: string): string {
  for (const t of [category.toLowerCase(), name.toLowerCase()]) {
    for (const [p, re] of PLATFORM_RE) if (re.test(t)) return p;
  }
  return "other";
}

// Base domains; subdomains of them are accepted too. "web" takes any public site.
const HOSTS: Record<Platform, string[]> = {
  telegram: ["t.me", "telegram.me", "telegram.dog"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  facebook: ["facebook.com", "fb.com", "fb.watch"],
  x: ["x.com", "twitter.com"],
  threads: ["threads.net", "threads.com"],
  vk: ["vk.com", "vk.ru", "vkvideo.ru"],
  max: ["max.ru"],
  whatsapp: ["whatsapp.com", "wa.me"],
  twitch: ["twitch.tv"],
  kick: ["kick.com"],
  spotify: ["spotify.com", "spotify.link"],
  soundcloud: ["soundcloud.com"],
  rutube: ["rutube.ru"],
  linkedin: ["linkedin.com"],
  reddit: ["reddit.com", "redd.it"],
  pinterest: ["pinterest.com", "pin.it", "pinterest.ru"],
  web: [],
};

function hostOk(host: string, platform: Platform): boolean {
  if (platform === "web") {
    return host.includes(".") && !/^[\d.]+$/.test(host) && !host.includes(":") && !/(^|\.)(localhost|local|internal)$/.test(host);
  }
  return HOSTS[platform].some((d) => host === d || host.endsWith(`.${d}`));
}

/** Normalises the buyer's link and checks it belongs to the platform. */
export function normalizeLink(raw: unknown, platform: Platform): string {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (platform === "telegram" && /^@[A-Za-z0-9_]{4,32}$/.test(s)) s = `https://t.me/${s.slice(1)}`;
  if (s && !/^https?:\/\//i.test(s)) s = `https://${s}`;
  if (!s || s.length > 300 || /[\s<>"'`\\]/.test(s)) throw new HttpError(400, "bad_link", "Укажите ссылку");
  let u: URL;
  try { u = new URL(s); } catch { throw new HttpError(400, "bad_link", "Ссылка некорректна"); }
  const host = u.hostname.toLowerCase();
  if (!hostOk(host, platform) || u.username || u.password || u.port) {
    throw new HttpError(400, "bad_link", `Нужна ссылка на ${platform === "web" ? "сайт" : PLATFORM_TITLE[platform]}`);
  }
  if (u.pathname.replace(/\/+$/, "") === "" && !u.search) throw new HttpError(400, "bad_link", "Ссылка должна вести на профиль, канал или публикацию");
  u.protocol = "https:";
  return u.toString();
}

function clean(e: unknown): string {
  if (e instanceof SmoError) {
    if (e.kind === "config") return "Сервис ещё не настроен";
    if (e.kind === "timeout" || e.kind === "network") return "Сервис сейчас не отвечает, попробуйте позже";
    if (/balance|funds|баланс/i.test(e.message)) return "Сервис временно недоступен";
    if (/autosmo/i.test(e.message)) return "Сервис временно недоступен";
    return e.message.slice(0, 200);
  }
  return "Не удалось выполнить операцию";
}

async function log(orderId: string, status: string | null, note: string) {
  try { await rpc("hm_smm_log", { p_order_id: orderId, p_status: status, p_note: note.slice(0, 1000) }); } catch (e) {
    console.error("smm log", (e as Error).message);
  }
}

// ------------------------------------------------------------- catalogue

export async function syncCatalog() {
  const list = await smo.services();
  if (!list.length) throw new HttpError(502, "empty_catalog", "AutoSMO вернул пустой каталог — ничего не меняю");
  const now = new Date().toISOString();
  const rows = list.map((s) => ({
    service_id: s.service, name: s.name || `Услуга ${s.service}`, description: s.description, type: s.type,
    category: s.category, platform: platformOf(s.category, s.name), rate: s.rate, min_qty: s.min, max_qty: s.max,
    refill: s.refill, cancel: s.cancel, available: true, synced_at: now,
  }));
  const { count: before } = await db().from("smm_services").select("service_id", { count: "exact", head: true });
  for (let i = 0; i < rows.length; i += 500) {
    // hidden / disabled / markup / retail are not in the payload, so they survive a sync.
    const { error } = await db().from("smm_services").upsert(rows.slice(i, i + 500), { onConflict: "service_id" });
    if (error) throw error;
  }
  const { data: gone, error: goneErr } = await db().from("smm_services").update({ available: false })
    .lt("synced_at", now).eq("available", true).select("service_id");
  if (goneErr) throw goneErr;
  const { count: after } = await db().from("smm_services").select("service_id", { count: "exact", head: true });
  const summary = { at: now, total: rows.length, added: Math.max((after ?? 0) - (before ?? 0), 0), gone: gone?.length ?? 0 };
  await db().from("app_settings").upsert({ key: "smm.sync", value: summary, updated_at: now });
  return summary;
}

async function autoSync() {
  if (!smo.smoConfigured()) return null;
  const last = (await getSetting<{ at?: string }>("smm.sync"))?.at;
  if (last && Date.now() - new Date(last).getTime() < SYNC_EVERY_MS) return null;
  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: "smm:sync", p_limit: 1, p_window_seconds: 1800 });
  if (!ok) return null;
  return await syncCatalog();
}

// ------------------------------------------------------------- buyers

export async function meta(user: AppUser) {
  const cfg = await getConfig();
  const enabled = cfg.enabled && smo.smoConfigured();
  const counts: Record<string, number> = {};
  if (enabled || user.isAdmin) {
    const { data, error } = await db().from("smm_services").select("platform, type, rate, markup_percent, retail_per_1000")
      .eq("available", true).eq("hidden", false).eq("disabled", false).in("platform", PLATFORMS as unknown as string[]);
    if (error) throw error;
    for (const r of data ?? []) {
      if (!SELLABLE_TYPES.has(String(r.type).toLowerCase()) || retailPer1000(r as ServiceRow, cfg) < Number(r.rate)) continue;
      counts[r.platform] = (counts[r.platform] ?? 0) + 1;
    }
  }
  return {
    enabled,
    platforms: PLATFORMS.map((p) => ({ id: p, title: PLATFORM_TITLE[p], count: counts[p] ?? 0 })),
  };
}

function serviceDto(s: ServiceRow, cfg: SmmConfig) {
  return {
    id: s.service_id, name: s.name, description: s.description, category: s.category, platform: s.platform,
    min: s.min_qty, max: s.max_qty, per1000: Math.round(retailPer1000(s, cfg) * 10000) / 10000,
    minPrice: cfg.min_price, refill: s.refill, cancel: s.cancel,
  };
}

function isPlatform(v: unknown): v is Platform {
  return typeof v === "string" && (PLATFORMS as readonly string[]).includes(v);
}

export async function services(url: URL, user: AppUser) {
  const cfg = await getConfig();
  if (!(cfg.enabled && smo.smoConfigured()) && !user.isAdmin) throw new HttpError(503, "smm_disabled", "Раздел временно недоступен");
  const platform = url.searchParams.get("platform");
  if (!isPlatform(platform)) throw new HttpError(400, "bad_platform", "Неизвестная платформа");
  const { data, error } = await db().from("smm_services").select("*").eq("platform", platform)
    .eq("available", true).eq("hidden", false).eq("disabled", false).order("category").order("service_id").limit(1000);
  if (error) throw error;
  const list = ((data ?? []) as ServiceRow[]).filter((s) => !unsellable(s, cfg)).map((s) => serviceDto(s, cfg));
  return { platform, services: list };
}

async function loadService(id: unknown): Promise<ServiceRow> {
  const sid = Number(id);
  if (!Number.isInteger(sid) || sid <= 0) throw new HttpError(400, "bad_service", "Выберите услугу");
  const { data, error } = await db().from("smm_services").select("*").eq("service_id", sid).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "service_not_found", "Услуга не найдена");
  return data as ServiceRow;
}

function checkQty(q: unknown, s: ServiceRow): number {
  const n = Number(q);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "bad_quantity", "Укажите количество");
  if (n < s.min_qty || n > s.max_qty) {
    throw new HttpError(400, "bad_quantity", `Количество: от ${s.min_qty} до ${s.max_qty}`, { min: s.min_qty, max: s.max_qty });
  }
  return n;
}

export async function quote(req: Request, user: AppUser) {
  const b = await readJson<{ service?: unknown; quantity?: unknown }>(req);
  const cfg = await getConfig();
  const s = await loadService(b.service);
  const why = unsellable(s, cfg);
  if (why && !(user.isAdmin && !s.hidden && !s.disabled)) throw new HttpError(409, "unavailable", why);
  const qty = checkQty(b.quantity, s);
  return { service: s.service_id, quantity: qty, price: priceFor(s, qty, cfg) };
}

const STATUS_LABEL: Record<string, string> = {
  reserved: "Оформляется", sending: "Оформляется", placed: "Выполняется", review: "Проверяется",
  completed: "Выполнен", partial: "Выполнен частично", canceled: "Отменён", refunded: "Возврат",
};

interface OrderRow {
  id: string; user_id: string; service_id: number; service_name: string; platform: string; link: string; quantity: number;
  rate: string | number; cost_usd: string | number; price_usd: string | number; status: string; supplier_order_id: number | null;
  supplier_status: string | null; start_count: number | null; remains: number | null; charge: string | number | null;
  refunded_usd: string | number; refill_id: string | null; refill_status: string | null; error_code: string | null;
  error_message: string | null; attempts: number; checked_at: string | null; created_at: string; updated_at: string;
  sent_at: string | null; placed_at: string | null; completed_at: string | null; refunded_at: string | null;
  idempotency_key: string; pricing: Record<string, unknown>;
}

function orderDto(o: OrderRow) {
  const delivered = o.remains == null ? null : Math.max(o.quantity - o.remains, 0);
  return {
    id: o.id, service: o.service_name, serviceId: o.service_id, platform: o.platform, link: o.link, quantity: o.quantity,
    price: Number(o.price_usd), refunded: Number(o.refunded_usd), status: o.status, statusLabel: STATUS_LABEL[o.status] ?? o.status,
    progress: o.status === "completed" ? { delivered: o.quantity, remains: 0 }
      : delivered == null ? null : { delivered, remains: o.remains },
    startCount: o.start_count,
    error: ["refunded", "canceled", "partial"].includes(o.status) ? (o.error_message ? clean(new SmoError("api", o.error_message)) : null) : null,
    createdAt: o.created_at, completedAt: o.completed_at,
  };
}

export async function createOrder(req: Request, user: AppUser) {
  const b = await readJson<{ service?: unknown; link?: unknown; quantity?: unknown; price?: unknown; key?: unknown }>(req);
  const key = typeof b.key === "string" ? b.key : "";
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, "bad_key", "Обновите страницу и попробуйте снова");

  // A repeat of the same request returns the order it created.
  const { data: existing } = await db().from("smm_orders").select("*").eq("user_id", user.id).eq("idempotency_key", key).maybeSingle();
  if (existing) return { order: orderDto(existing as OrderRow) };

  const cfg = await getConfig();
  if (!cfg.enabled && !user.isAdmin) throw new HttpError(503, "smm_disabled", "Раздел временно недоступен");
  if (!smo.smoConfigured()) throw new HttpError(503, "smm_disabled", "Раздел временно недоступен");
  const s = await loadService(b.service);
  const why = unsellable(s, cfg);
  if (why) throw new HttpError(409, "unavailable", why);
  const platform = s.platform as Platform;
  const link = normalizeLink(b.link, platform);
  const qty = checkQty(b.quantity, s);
  const price = priceFor(s, qty, cfg);
  const cost = costFor(s, qty);
  const expected = Number(b.price);
  if (!Number.isFinite(expected) || Math.round(expected * 100) !== Math.round(price * 100)) {
    throw new HttpError(409, "price_changed", "Цена изменилась, проверьте сумму", { price });
  }

  let created: { order_id: string; status: string; created: boolean };
  try {
    created = await rpc("hm_smm_order_create", {
      p_user_id: user.id, p_idempotency_key: key, p_service_id: s.service_id, p_service_name: s.name, p_platform: platform,
      p_link: link, p_quantity: qty, p_rate: Number(s.rate), p_cost_usd: Math.round(cost * 1e6) / 1e6, p_price_usd: price,
      p_pricing: { markup_percent: N(s.markup_percent) ?? cfg.markup_percent, retail_per_1000: retailPer1000(s, cfg), min_price: cfg.min_price },
    });
  } catch (e) {
    const code = dbErrorCode(e);
    if (code === "insufficient_funds") throw new HttpError(402, "insufficient_funds", "Недостаточно средств на балансе", { price });
    if (code === "user_blocked") throw new HttpError(403, "user_blocked", "Аккаунт заблокирован");
    if (code === "invalid_request") throw new HttpError(400, "invalid_request", "Проверьте ссылку и количество");
    throw e;
  }

  if (created.created) await send(created.order_id);
  return { order: await orderFor(created.order_id, user.id) };
}

async function orderFor(id: string, userId: string) {
  const { data, error } = await db().from("smm_orders").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Заказ не найден");
  return orderDto(data as OrderRow);
}

/** Sends a paid order to AutoSMO once. Never resends: an unclear outcome goes to review. */
async function send(orderId: string) {
  const claimed = await rpc<boolean>("hm_smm_order_claim", { p_order_id: orderId });
  if (!claimed) return;
  const { data: o } = await db().from("smm_orders").select("*").eq("id", orderId).single();
  const order = o as OrderRow;
  try {
    const supplierId = await smo.addOrder({ service: order.service_id, link: order.link, quantity: order.quantity }, orderId);
    await rpc("hm_smm_order_placed", { p_order_id: orderId, p_supplier_order_id: supplierId, p_note: `Заказ принят поставщиком: #${supplierId}` });
  } catch (e) {
    if (e instanceof SmoError && (e.kind === "api" || e.kind === "config" || (e.kind === "http" && e.status != null && e.status >= 400 && e.status < 500))) {
      // A clear refusal: nothing was created at the supplier.
      await rpc("hm_smm_order_refund", {
        p_order_id: orderId, p_amount: null, p_status: "refunded", p_code: `smo_${e.kind}`, p_message: e.message.slice(0, 300),
        p_from: ["sending"],
      });
      if (/balance|funds/i.test(e.message)) notifyAdmins("⚠️ AutoSMO: не хватает баланса поставщика, заказ возвращён покупателю. Пополните баланс AutoSMO.", "smm:balance", 1800);
    } else {
      const msg = e instanceof SmoError ? e.message : (e as Error).message;
      await rpc("hm_smm_order_review", { p_order_id: orderId, p_code: e instanceof SmoError ? `smo_${e.kind}` : "internal", p_message: msg.slice(0, 300) });
      notifyAdmins(`⚠️ Накрутка: заказ ${orderId.slice(0, 8)} — ответ AutoSMO не получен (${msg.slice(0, 120)}). Проверьте в панели AutoSMO и в админке: «SMM» → «Заказы».`, `smm:review:${orderId}`, 86400);
    }
  }
}

export async function listOrders(url: URL, user: AppUser) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 1000 }) ?? 1;
  const size = 30;
  const { data, error } = await db().from("smm_orders").select("*").eq("user_id", user.id)
    .order("created_at", { ascending: false }).range((page - 1) * size, page * size);
  if (error) throw error;
  const rows = (data ?? []) as OrderRow[];
  return { orders: rows.slice(0, size).map(orderDto), hasNextPage: rows.length > size };
}

export async function getOrder(id: string, user: AppUser) {
  const { data, error } = await db().from("smm_orders").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Заказ не найден");
  const o = data as OrderRow;
  if (o.status === "placed" && (!o.checked_at || Date.now() - new Date(o.checked_at).getTime() > CHECK_EVERY_MS)) {
    try { await follow([o]); } catch (e) { console.error("smm follow", (e as Error).message); }
    return { order: await orderFor(id, user.id) };
  }
  return { order: orderDto(o) };
}

// ------------------------------------------------------------- following

function isDone(st: string) { return st.toLowerCase() === "completed"; }
function isPartial(st: string) { return st.toLowerCase() === "partial"; }
function isCanceled(st: string) { return /^(canceled|cancelled|refunded)$/i.test(st); }

async function userTg(userId: string): Promise<number | null> {
  const { data } = await db().from("users").select("telegram_id").eq("id", userId).maybeSingle();
  return data ? Number(data.telegram_id) : null;
}

/** Applies AutoSMO statuses to placed orders (any number; batched by 100). */
async function follow(orders: OrderRow[]) {
  const placed = orders.filter((o) => o.status === "placed" && o.supplier_order_id);
  const out = { checked: 0, completed: 0, partial: 0, canceled: 0, errors: 0 };
  for (let i = 0; i < placed.length; i += 100) {
    const batch = placed.slice(i, i + 100);
    const st = await smo.statuses(batch.map((o) => Number(o.supplier_order_id)));
    for (const o of batch) {
      out.checked++;
      const s = st[String(o.supplier_order_id)];
      const now = new Date().toISOString();
      if (!s || "error" in s) {
        out.errors++;
        await db().from("smm_orders").update({ checked_at: now, error_message: s ? String(s.error).slice(0, 300) : "Нет ответа" }).eq("id", o.id).eq("status", "placed");
        continue;
      }
      await db().from("smm_orders").update({
        checked_at: now, supplier_status: s.status.slice(0, 60), start_count: s.start_count, remains: s.remains,
        charge: s.charge, error_message: null,
      }).eq("id", o.id).eq("status", "placed");

      let msg: string | null = null;
      if (isDone(s.status)) {
        const r = await rpc<{ changed: boolean }>("hm_smm_order_complete", { p_order_id: o.id, p_note: "Выполнено поставщиком" });
        if (r.changed) { out.completed++; msg = `✅ Накрутка выполнена: ${o.service_name}, ${o.quantity} шт.`; }
      } else if (isPartial(s.status)) {
        if (s.remains == null || s.remains < 0 || s.remains > o.quantity) {
          await log(o.id, "placed", `Частичное выполнение без корректного остатка (${s.remains}) — нужна проверка администратором`);
          continue;
        }
        const amount = Math.floor(Number(o.price_usd) * s.remains / o.quantity * 100) / 100;
        const r = await rpc<{ status: string; amount?: number }>("hm_smm_order_refund", {
          p_order_id: o.id, p_amount: amount, p_status: "partial", p_code: "partial",
          p_message: `не выполнено ${s.remains} из ${o.quantity}`, p_from: ["placed"],
        });
        if (r.status === "partial") { out.partial++; msg = `Накрутка выполнена частично: ${o.service_name}. Возвращено на баланс $${amount.toFixed(2)}.`; }
      } else if (isCanceled(s.status)) {
        const r = await rpc<{ status: string }>("hm_smm_order_refund", {
          p_order_id: o.id, p_amount: null, p_status: "canceled", p_code: "canceled", p_message: "отменён поставщиком", p_from: ["placed"],
        });
        if (r.status === "canceled") { out.canceled++; msg = `Накрутка отменена: ${o.service_name}. Деньги вернулись на баланс.`; }
      }
      if (msg) {
        const tg = await userTg(o.user_id);
        if (tg) await notifyUser(tg, msg);
      }
    }
  }
  return out;
}

/** Cron: stale states, open orders, periodic catalogue sync. */
export async function reconcileSmm(limit = 100) {
  const out: Record<string, unknown> = {};
  const nowMs = Date.now();

  // Paid but never claimed (the request died before sending): nothing went to the supplier.
  const { data: stuck } = await db().from("smm_orders").select("id").eq("status", "reserved")
    .lt("created_at", new Date(nowMs - RESERVED_TIMEOUT_MS).toISOString()).limit(50);
  for (const r of stuck ?? []) {
    await rpc("hm_smm_order_refund", { p_order_id: r.id, p_amount: null, p_status: "refunded", p_code: "not_sent", p_message: "заказ не был отправлен", p_from: ["reserved"] });
  }
  out.refundedUnsent = stuck?.length ?? 0;

  // Claimed but no outcome recorded: the request may have reached AutoSMO.
  const { data: lost } = await db().from("smm_orders").select("id").eq("status", "sending")
    .lt("sent_at", new Date(nowMs - SENDING_TIMEOUT_MS).toISOString()).limit(50);
  for (const r of lost ?? []) {
    if (await rpc<boolean>("hm_smm_order_review", { p_order_id: r.id, p_code: "lost", p_message: "Ответ поставщика не записан — проверьте заказ в панели AutoSMO" })) {
      notifyAdmins(`⚠️ Накрутка: заказ ${String(r.id).slice(0, 8)} требует проверки (ответ AutoSMO не записан).`, `smm:review:${r.id}`, 86400);
    }
  }
  out.toReview = lost?.length ?? 0;

  if (smo.smoConfigured()) {
    const { data: open, error } = await db().from("smm_orders").select("*").eq("status", "placed")
      .or(`checked_at.is.null,checked_at.lt.${new Date(nowMs - CHECK_EVERY_MS).toISOString()}`)
      .order("checked_at", { ascending: true, nullsFirst: true }).limit(limit);
    if (error) throw error;
    out.follow = await follow((open ?? []) as OrderRow[]);
    try { out.sync = await autoSync(); } catch (e) { out.sync = { error: (e as Error).message }; }
  }
  return out;
}

// ------------------------------------------------------------- admin

export async function adminOverview() {
  const cfg = await getConfig();
  const configured = smo.smoConfigured();
  let connection: { ok: boolean; message: string; balance?: number; currency?: string } = { ok: false, message: "Секрет AUTOSMO_API_KEY не задан в Supabase" };
  if (configured) {
    try {
      const b = await smo.balance();
      connection = {
        ok: b.currency === "USD", balance: b.balance, currency: b.currency,
        message: b.currency === "USD" ? "Подключено" : `Валюта баланса ${b.currency || "?"}: цены считаются в USD, продажи небезопасны`,
      };
    } catch (e) {
      connection = { ok: false, message: e instanceof SmoError ? (e.kind === "api" ? `AutoSMO: ${e.message}` : e.message) : "Ошибка" };
    }
  }
  const { data: svc, error } = await db().from("smm_services").select("platform, available, hidden, disabled, type, rate, markup_percent, retail_per_1000");
  if (error) throw error;
  const services = { total: 0, available: 0, onSale: 0, belowCost: 0, byPlatform: {} as Record<string, number> };
  for (const s of (svc ?? []) as ServiceRow[]) {
    services.total++;
    if (s.available) services.available++;
    if (s.available && retailPer1000(s, cfg) < Number(s.rate)) services.belowCost++;
    if (!unsellable(s, cfg)) { services.onSale++; services.byPlatform[s.platform] = (services.byPlatform[s.platform] ?? 0) + 1; }
  }
  const { data: ord } = await db().from("smm_orders").select("status, price_usd, refunded_usd, cost_usd, charge, created_at")
    .gte("created_at", new Date(Date.now() - 30 * 86400_000).toISOString()).limit(5000);
  const orders: Record<string, number> = {};
  let revenue = 0, cost = 0;
  for (const o of ord ?? []) {
    orders[o.status] = (orders[o.status] ?? 0) + 1;
    if (["placed", "completed", "partial"].includes(o.status)) {
      revenue += Number(o.price_usd) - Number(o.refunded_usd);
      cost += o.charge != null ? Number(o.charge) : Number(o.cost_usd);
    }
  }
  const { count: errors24h } = await db().from("smm_api_errors").select("id", { count: "exact", head: true })
    .gte("created_at", new Date(Date.now() - 86400_000).toISOString());
  return {
    config: cfg, configured, connection, services, lastSync: await getSetting("smm.sync"),
    orders, month: { revenue: Math.round(revenue * 100) / 100, cost: Math.round(cost * 100) / 100, profit: Math.round((revenue - cost) * 100) / 100 },
    errors24h: errors24h ?? 0,
  };
}

export async function adminSync() {
  try { return await syncCatalog(); } catch (e) {
    if (e instanceof SmoError) throw new HttpError(502, `smo_${e.kind}`, e.message);
    throw e;
  }
}

export async function adminPutSettings(req: Request, admin: AppUser) {
  const b = await readJson<Partial<SmmConfig>>(req);
  const cur = await getConfig();
  const next = { ...cur };
  if (b.enabled !== undefined) next.enabled = b.enabled === true;
  if (b.markup_percent !== undefined) {
    const m = Number(b.markup_percent);
    if (!Number.isFinite(m) || m < 0 || m > 1000) throw new HttpError(400, "bad_markup", "Наценка: от 0 до 1000%");
    next.markup_percent = m;
  }
  if (b.min_price !== undefined) {
    const m = Number(b.min_price);
    if (!Number.isFinite(m) || m < 0.01 || m > 100) throw new HttpError(400, "bad_min_price", "Минимальная цена заказа: от $0.01 до $100");
    next.min_price = m;
  }
  if (next.enabled && !smo.smoConfigured()) throw new HttpError(409, "not_configured", "Сначала задайте секрет AUTOSMO_API_KEY");
  await db().from("app_settings").upsert({ key: "smm.config", value: next, updated_at: new Date().toISOString(), updated_by: admin.telegram_id });
  return { config: next };
}

export async function adminServices(url: URL) {
  const cfg = await getConfig();
  const platform = url.searchParams.get("platform");
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80).replace(/[%_,()]/g, "");
  let req = db().from("smm_services").select("*").order("platform").order("category").order("service_id").limit(300);
  if (platform && platform !== "all") req = req.eq("platform", platform);
  if (q) req = /^\d+$/.test(q) ? req.eq("service_id", Number(q)) : req.or(`name.ilike.%${q}%,category.ilike.%${q}%`);
  if (url.searchParams.get("filter") === "off") req = req.or("hidden.eq.true,disabled.eq.true,available.eq.false");
  const { data, error } = await req;
  if (error) throw error;
  return {
    services: ((data ?? []) as ServiceRow[]).map((s) => {
      const retail = retailPer1000(s, cfg);
      return {
        id: s.service_id, name: s.name, category: s.category, platform: s.platform, type: s.type, rate: Number(s.rate),
        retail: Math.round(retail * 10000) / 10000, profitPer1000: Math.round((retail - Number(s.rate)) * 10000) / 10000,
        markupPercent: N(s.markup_percent), retailFixed: N(s.retail_per_1000), min: s.min_qty, max: s.max_qty,
        refill: s.refill, cancel: s.cancel, available: s.available, hidden: s.hidden, disabled: s.disabled,
        onSale: !unsellable(s, cfg), reason: unsellable(s, cfg), syncedAt: s.synced_at,
      };
    }),
  };
}

export async function adminUpdateService(id: number, req: Request, admin: AppUser) {
  const b = await readJson<{ hidden?: unknown; disabled?: unknown; markup_percent?: unknown; retail_per_1000?: unknown }>(req);
  const s = await loadService(id);
  const patch: Record<string, unknown> = {};
  if (b.hidden !== undefined) patch.hidden = b.hidden === true;
  if (b.disabled !== undefined) patch.disabled = b.disabled === true;
  if (b.markup_percent !== undefined) {
    if (b.markup_percent === null || b.markup_percent === "") patch.markup_percent = null;
    else {
      const m = Number(b.markup_percent);
      if (!Number.isFinite(m) || m < 0 || m > 1000) throw new HttpError(400, "bad_markup", "Наценка: от 0 до 1000%");
      patch.markup_percent = m;
    }
  }
  if (b.retail_per_1000 !== undefined) {
    if (b.retail_per_1000 === null || b.retail_per_1000 === "") patch.retail_per_1000 = null;
    else {
      const r = Number(b.retail_per_1000);
      if (!Number.isFinite(r) || r <= 0) throw new HttpError(400, "bad_price", "Укажите цену за 1000");
      if (r < Number(s.rate)) throw new HttpError(400, "below_cost", `Цена ниже себестоимости ($${Number(s.rate)} за 1000)`);
      patch.retail_per_1000 = r;
    }
  }
  if (!Object.keys(patch).length) throw new HttpError(400, "nothing", "Нечего менять");
  const { error } = await db().from("smm_services").update(patch).eq("service_id", id);
  if (error) throw error;
  console.log(`smm service ${id} updated by ${admin.telegram_id}: ${Object.keys(patch).join(",")}`);
  return { ok: true };
}

export async function adminOrders(url: URL) {
  const status = url.searchParams.get("status");
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 1000 }) ?? 1;
  const size = 50;
  let req = db().from("smm_orders").select("*").order("created_at", { ascending: false }).range((page - 1) * size, page * size);
  if (status && status !== "all") req = req.eq("status", status);
  const { data, error } = await req;
  if (error) throw error;
  const rows = (data ?? []) as OrderRow[];
  return { orders: rows.slice(0, size).map(adminOrderDto), hasNextPage: rows.length > size };
}

function adminOrderDto(o: OrderRow) {
  return {
    ...orderDto(o), userId: o.user_id, supplierOrderId: o.supplier_order_id, supplierStatus: o.supplier_status,
    cost: Number(o.cost_usd), charge: o.charge == null ? null : Number(o.charge), remains: o.remains,
    errorCode: o.error_code, errorMessage: o.error_message, refillId: o.refill_id, refillStatus: o.refill_status,
    checkedAt: o.checked_at, sentAt: o.sent_at,
  };
}

export async function adminOrderDetail(id: string) {
  const { data, error } = await db().from("smm_orders").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Заказ не найден");
  const { data: events } = await db().from("smm_order_events").select("status, note, created_at").eq("order_id", id).order("id");
  const { data: user } = await db().from("users").select("telegram_id, username").eq("id", (data as OrderRow).user_id).maybeSingle();
  return { order: adminOrderDto(data as OrderRow), events: events ?? [], user };
}

export async function adminOrderAction(id: string, action: string, req: Request, admin: AppUser) {
  const { data, error } = await db().from("smm_orders").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "not_found", "Заказ не найден");
  const o = data as OrderRow;
  const b = await readJson<{ amount?: unknown; supplierOrderId?: unknown }>(req);
  const who = `админ ${admin.telegram_id}`;
  try {
    if (action === "check") {
      if (o.status !== "placed") throw new HttpError(409, "invalid_state", "Проверять можно только выполняющийся заказ");
      return { result: await follow([o]) };
    }
    if (action === "link") {
      // review: the admin found the order in the AutoSMO panel.
      const sid = Number(b.supplierOrderId);
      if (!Number.isInteger(sid) || sid <= 0) throw new HttpError(400, "bad_id", "Укажите номер заказа AutoSMO");
      if (o.status !== "review") throw new HttpError(409, "invalid_state", "Связать можно только заказ на проверке");
      await rpc("hm_smm_order_placed", { p_order_id: id, p_supplier_order_id: sid, p_note: `Связан с заказом AutoSMO #${sid} (${who})` });
      return { ok: true };
    }
    if (action === "refund") {
      if (!["review", "placed", "reserved"].includes(o.status)) throw new HttpError(409, "invalid_state", "Этот заказ уже закрыт");
      const amount = b.amount === undefined || b.amount === null || b.amount === "" ? null : Number(b.amount);
      if (amount !== null && (!Number.isFinite(amount) || amount <= 0 || amount > Number(o.price_usd))) {
        throw new HttpError(400, "bad_amount", `Сумма: до $${Number(o.price_usd).toFixed(2)}`);
      }
      const full = amount === null || Math.round(amount * 100) >= Math.round(Number(o.price_usd) * 100);
      const r = await rpc("hm_smm_order_refund", {
        p_order_id: id, p_amount: amount, p_status: full ? "refunded" : "partial", p_code: "admin_refund",
        p_message: `возврат администратором`, p_from: [o.status],
      });
      await log(id, null, `Возврат выполнил ${who}`);
      return { result: r };
    }
    if (action === "cancel") {
      if (o.status !== "placed" || !o.supplier_order_id) throw new HttpError(409, "invalid_state", "Отменить можно только выполняющийся заказ");
      const s = await loadService(o.service_id);
      if (!s.cancel) throw new HttpError(409, "not_supported", "Эта услуга не поддерживает отмену");
      await smo.cancel(o.supplier_order_id, id);
      await log(id, null, `Запрошена отмена у поставщика (${who}); деньги вернутся, когда статус станет «Canceled»`);
      return { ok: true };
    }
    if (action === "refill") {
      if (!["completed", "partial"].includes(o.status) || !o.supplier_order_id) throw new HttpError(409, "invalid_state", "Докрутка доступна после выполнения");
      const s = await loadService(o.service_id);
      if (!s.refill) throw new HttpError(409, "not_supported", "Эта услуга не поддерживает докрутку");
      const rid = await smo.refill(o.supplier_order_id, id);
      await db().from("smm_orders").update({ refill_id: rid, refill_status: "Pending" }).eq("id", id);
      await log(id, null, `Запрошена докрутка #${rid} (${who})`);
      return { ok: true, refill: rid };
    }
    if (action === "refill-status") {
      if (!o.refill_id) throw new HttpError(409, "invalid_state", "Докрутку не запрашивали");
      const st = await smo.refillStatus(o.refill_id);
      await db().from("smm_orders").update({ refill_status: st.slice(0, 60) }).eq("id", id);
      return { status: st };
    }
  } catch (e) {
    if (e instanceof SmoError) throw new HttpError(502, `smo_${e.kind}`, `AutoSMO: ${e.message}`);
    const code = dbErrorCode(e);
    if (code) throw new HttpError(409, code, code === "invalid_state" ? "Состояние заказа изменилось, обновите" : code);
    throw e;
  }
  throw new HttpError(404, "not_found", "Неизвестное действие");
}

export async function adminErrors(url: URL) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 1000 }) ?? 1;
  const { data, error } = await db().from("smm_api_errors").select("*").order("created_at", { ascending: false }).range((page - 1) * 50, page * 50 - 1);
  if (error) throw error;
  return { errors: data ?? [] };
}
