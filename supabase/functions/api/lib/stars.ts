// Telegram Stars and Telegram Premium for HolyMarket buyers, bought on
// fragment.com (lib/fragment.ts) and paid from the shop wallet.
//
// Money flow:
//   1. The buyer confirms: the server recomputes the price from the admin's
//      settings, checks the recipient on Fragment when it can, and
//      hm_frag_order_create reserves the money in one transaction (idempotent
//      per request key).
//   2. A worker claims the order (lease) and, only if automatic buying is on,
//      asks Fragment for the price and the payment transaction. Every check
//      happens before anything is signed: recipient, price cap, destination,
//      amounts, wallet balance.
//   3. The status 'sending' with the wallet seqno is written before broadcast.
//      The order is completed only when the wallet transaction paying Fragment
//      is found on chain and succeeded (for USD₮, the whole jetton trace).
//   4. Nothing paid (message expired, seqno unchanged): retried, then the
//      reserve is returned once. Anything unclear goes to the admin ('review')
//      with the money still reserved; the admin refunds or confirms.
//   5. Anything the server must not decide alone (automatic buying off,
//      Fragment login expired, KYC, price above the cap, wallet short) goes to
//      'manual': the admin buys on fragment.com by hand and marks it done, or
//      refunds, or retries once the cause is fixed.

import { Cell } from "npm:@ton/core@0.60.1";
import type { AppUser } from "./auth.ts";
import { decryptJson, encryptJson } from "./crypto.ts";
import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { getRates } from "./fx.ts";
import { HttpError, readJson } from "./http.ts";
import { notifyAdmins, notifyUser } from "./notify.ts";
import { ceilCents } from "./pricing.ts";
import { currentSeqno, sendTx, WalletError, walletConfigured, walletRaw, walletState } from "./rentwallet.ts";
import { rawOf, tonapi, TonApiError, usdtWalletOf } from "./ton.ts";
import {
  cleanUsername, type Cookies, type FragTx, FragmentClient, FragmentError, loginPoll, loginStart, type LoginState,
  parseCookies, REQUIRED_COOKIES,
} from "./fragment.ts";

export type Kind = "stars" | "premium";
const NANO = 1_000_000_000;
const USDT = 1_000_000;
const JETTON_TRANSFER = 0x0f8a7ea5;
const MAX_JETTON_GAS = 300_000_000n;   // 0.3 GRAM at most for a USD₮ transfer's fee
const FEE_RESERVE = 50_000_000n;       // 0.05 GRAM kept for the network fee
const VALID_FOR = 90;                  // seconds a signed payment stays valid
const EXPIRE_GRACE = 60;
const JETTON_SETTLE = 180;
const MAX_TEMP_ATTEMPTS = 5;
const PERIODS = [3, 6, 12] as const;

// ------------------------------------------------------------ settings

interface PeriodCfg { enabled: boolean; cost_usd: number }
export interface Config {
  auto: "off" | "auto";
  pay: "usdt" | "ton";
  max_slippage_percent: number;
  kzt_per_usd: number | null;
  stars: { enabled: boolean; min: number; max: number; presets: number[]; cost_per_star_usd: number; markup_percent: number; daily_limit: number };
  premium: { enabled: boolean; markup_percent: number; daily_limit: number; periods: Record<string, PeriodCfg> };
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

function normConfig(v: unknown): Config {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, any>;
  const s = (o.stars ?? {}) as Record<string, any>;
  const p = (o.premium ?? {}) as Record<string, any>;
  const defaults: Record<string, number> = { "3": 11.99, "6": 15.99, "12": 28.99 };
  const periods: Record<string, PeriodCfg> = {};
  for (const m of PERIODS) {
    const x = (p.periods ?? {})[String(m)] ?? {};
    periods[String(m)] = { enabled: x.enabled !== false, cost_usd: num(x.cost_usd, defaults[String(m)]) };
  }
  const min = Math.floor(num(s.min, 50));
  return {
    auto: o.auto === "auto" ? "auto" : "off",
    pay: o.pay === "ton" ? "ton" : "usdt",
    max_slippage_percent: num(o.max_slippage_percent, 5),
    kzt_per_usd: o.kzt_per_usd == null || o.kzt_per_usd === "" ? null : num(o.kzt_per_usd, 0) || null,
    stars: {
      enabled: !!s.enabled, min, max: Math.max(min, Math.min(1_000_000, Math.floor(num(s.max, 10_000)))),
      presets: (Array.isArray(s.presets) ? s.presets : [50, 100, 250, 500, 1000, 2500]).map((x: unknown) => Math.floor(num(x, 0))).filter((x: number) => x > 0).slice(0, 8),
      cost_per_star_usd: num(s.cost_per_star_usd, 0.015), markup_percent: num(s.markup_percent, 15), daily_limit: Math.floor(num(s.daily_limit, 100_000)),
    },
    premium: { enabled: !!p.enabled, markup_percent: num(p.markup_percent, 15), daily_limit: Math.floor(num(p.daily_limit, 20)), periods },
  };
}

function validateConfig(c: Config): string | null {
  if (c.max_slippage_percent < 0 || c.max_slippage_percent > 30) return "Допуск цены Fragment: от 0 до 30%";
  if (c.kzt_per_usd != null && (c.kzt_per_usd < 100 || c.kzt_per_usd > 5000)) return "Курс тенге: от 100 до 5000 ₸ за $1";
  if (!(c.stars.cost_per_star_usd > 0.001 && c.stars.cost_per_star_usd < 1)) return "Закупка за 1 звезду: от $0.001 до $1";
  for (const mk of [c.stars.markup_percent, c.premium.markup_percent]) if (mk < 0 || mk > 300) return "Наценка: от 0 до 300%";
  if (c.stars.min < 50) return "Минимум звёзд: не меньше 50 (так требует Fragment)";
  if (c.stars.max > 1_000_000 || c.stars.max < c.stars.min) return "Максимум звёзд: от минимума до 1 000 000";
  if (c.stars.presets.some((x) => x < c.stars.min || x > c.stars.max)) return "Готовые варианты должны быть в пределах минимума и максимума";
  for (const m of PERIODS) {
    const pc = c.premium.periods[String(m)];
    if (!(pc.cost_usd > 1 && pc.cost_usd < 200)) return `Закупка Premium ${m} мес.: от $1 до $200`;
  }
  if (c.stars.daily_limit < 0 || c.premium.daily_limit < 0) return "Суточные лимиты не могут быть отрицательными";
  return null;
}

export async function getConfig(): Promise<Config> {
  return normConfig(await getSetting("fragment.config"));
}

async function setSetting(key: string, value: unknown) {
  const { error } = await db().from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

// ------------------------------------------------------------- pricing

function stars(cfg: Config, qty: number) {
  const cost = qty * cfg.stars.cost_per_star_usd;
  return { cost: Number(cost.toFixed(4)), price: ceilCents(cost * (1 + cfg.stars.markup_percent / 100)) };
}
function premium(cfg: Config, months: number) {
  const cost = cfg.premium.periods[String(months)].cost_usd;
  return { cost, price: ceilCents(cost * (1 + cfg.premium.markup_percent / 100)) };
}

async function kztRate(cfg: Config): Promise<number | null> {
  if (cfg.kzt_per_usd) return cfg.kzt_per_usd;
  try { return (await getRates()).kztPerUsd ?? null; } catch { return null; }
}

function priceFor(cfg: Config, kind: Kind, quantity: number): { cost: number; price: number } {
  if (kind === "stars") {
    if (!cfg.stars.enabled) throw new HttpError(403, "disabled", "Покупка Stars сейчас недоступна");
    if (!Number.isInteger(quantity) || quantity < cfg.stars.min || quantity > cfg.stars.max) {
      throw new HttpError(400, "bad_quantity", `Количество звёзд: от ${cfg.stars.min} до ${cfg.stars.max}`);
    }
    return stars(cfg, quantity);
  }
  if (!cfg.premium.enabled) throw new HttpError(403, "disabled", "Покупка Premium сейчас недоступна");
  if (!PERIODS.includes(quantity as 3) || !cfg.premium.periods[String(quantity)].enabled) {
    throw new HttpError(400, "bad_period", "Такой срок Premium сейчас недоступен");
  }
  return premium(cfg, quantity);
}

export async function meta(user: AppUser) {
  const cfg = await getConfig();
  return {
    available: cfg.stars.enabled || cfg.premium.enabled,
    kzt_per_usd: await kztRate(cfg),
    own_username: user.username ?? null,
    stars: {
      enabled: cfg.stars.enabled, min: cfg.stars.min, max: cfg.stars.max, presets: cfg.stars.presets,
      prices: cfg.stars.presets.map((q) => ({ quantity: q, price_usd: stars(cfg, q).price })),
      per_star_usd: Number((cfg.stars.cost_per_star_usd * (1 + cfg.stars.markup_percent / 100)).toFixed(5)),
    },
    premium: {
      enabled: cfg.premium.enabled,
      periods: PERIODS.filter((m) => cfg.premium.periods[String(m)].enabled).map((m) => ({ months: m, price_usd: premium(cfg, m).price })),
    },
  };
}

export async function quote(req: Request) {
  const b = await readJson<{ kind?: string; quantity?: number }>(req);
  const kind: Kind = b.kind === "premium" ? "premium" : "stars";
  const cfg = await getConfig();
  const { price } = priceFor(cfg, kind, Math.floor(Number(b.quantity)));
  const kzt = await kztRate(cfg);
  return { price_usd: price, kzt: kzt ? Math.ceil(price * kzt) : null, kzt_per_usd: kzt };
}

// ------------------------------------------------------- Fragment session

interface SessionRec { enc: string; saved_at: string; source: "login" }
interface StatusRec { ok: boolean | null; checked_at: string | null; message: string | null; paused: string | null }

async function getSession(): Promise<{ cookies: Cookies; source: "login" | "env" } | null> {
  const rec = await getSetting<SessionRec>("fragment.session");
  if (rec?.enc) {
    try {
      const c = await decryptJson<Cookies>(rec.enc);
      if (c && REQUIRED_COOKIES.every((k) => c[k])) return { cookies: c, source: "login" };
    } catch (e) { console.error("fragment session decrypt", e); }
  }
  const env = parseCookies(Deno.env.get("FRAGMENT_COOKIES"));
  if (REQUIRED_COOKIES.every((k) => env[k])) return { cookies: env, source: "env" };
  return null;
}

async function setStatus(patch: Partial<StatusRec>) {
  const cur = (await getSetting<StatusRec>("fragment.status")) ?? { ok: null, checked_at: null, message: null, paused: null };
  await setSetting("fragment.status", { ...cur, ...patch, checked_at: new Date().toISOString() });
}

async function logError(method: string, kind: string, message: string, orderId?: string | null) {
  await db().from("fragment_api_errors").insert({ method, error_kind: kind, message: message.slice(0, 1000), order_id: orderId ?? null })
    .then(() => {}, () => {});
}

// --------------------------------------------------------------- orders

const COLS = "id,user_id,kind,recipient,recipient_name,quantity,price_usd,cost_usd_est,kzt_per_usd,status,pay_method,fragment_req_id,pay_units,pay_usd,tx,valid_until,wallet_seqno,msg_hash,chain_tx,lease_until,error_code,error_message,admin_note,attempts,created_at,updated_at,sent_at,completed_at,refunded_at";

interface Order {
  id: string; user_id: string; kind: Kind; recipient: string; recipient_name: string | null; quantity: number;
  price_usd: string; cost_usd_est: string; kzt_per_usd: string | null; status: string; pay_method: string | null;
  fragment_req_id: string | null; pay_units: string | null; pay_usd: string | null;
  tx: { address: string; amount: string; valid_until: number } | null; valid_until: string | null;
  wallet_seqno: number | null; msg_hash: string | null; chain_tx: string | null; lease_until: string | null;
  error_code: string | null; error_message: string | null; admin_note: string | null; attempts: number;
  created_at: string; updated_at: string; sent_at: string | null; completed_at: string | null; refunded_at: string | null;
}

async function getOrder(id: string): Promise<Order | null> {
  const { data, error } = await db().from("fragment_orders").select(COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data as Order | null;
}

async function setOrder(id: string, patch: Record<string, unknown>, whereStatus?: string): Promise<boolean> {
  let q = db().from("fragment_orders").update(patch).eq("id", id);
  if (whereStatus) q = q.eq("status", whereStatus);
  const { data, error } = await q.select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function log(id: string, status: string | null, note: string) {
  await rpc("hm_frag_log", { p_order_id: id, p_status: status, p_note: note.slice(0, 500) }).catch(() => {});
}

const STATUS_TEXT: Record<string, string> = {
  reserved: "В очереди", processing: "Оформляем на Fragment", sending: "Ждём подтверждения оплаты",
  manual: "Выполняет администратор", review: "Проверяем оплату", completed: "Выполнен", refunded: "Деньги возвращены",
};

function what(o: Pick<Order, "kind" | "quantity">): string {
  return o.kind === "stars" ? `${o.quantity} Stars` : `Telegram Premium на ${o.quantity} мес.`;
}

function dto(o: Order) {
  return {
    id: o.id, kind: o.kind, recipient: o.recipient, recipient_name: o.recipient_name, quantity: o.quantity,
    price_usd: Number(o.price_usd), kzt: o.kzt_per_usd ? Math.ceil(Number(o.price_usd) * Number(o.kzt_per_usd)) : null,
    status: o.status, status_text: STATUS_TEXT[o.status] ?? o.status,
    error: o.status === "refunded" ? o.error_message : null,
    created_at: o.created_at, completed_at: o.completed_at,
  };
}

async function userRate(user: AppUser, what: string, limit: number) {
  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `frag:${what}:${user.id}`, p_limit: limit, p_window_seconds: 60 });
  if (!ok) throw new HttpError(429, "too_many_requests", "Слишком много запросов, подождите минуту");
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<undefined>((r) => { t = setTimeout(() => r(undefined), ms); })]).finally(() => clearTimeout(t));
}

/** Checks the recipient on Fragment before money moves. null: could not check (Fragment off or slow). */
async function checkRecipient(kind: Kind, username: string, quantity: number): Promise<{ found: boolean; name: string } | null> {
  const s = await getSession();
  if (!s) return null;
  try {
    const c = new FragmentClient(s.cookies);
    const r = await withTimeout(kind === "stars" ? c.starsRecipient(username) : c.premiumRecipient(username, quantity), 9000);
    if (r === undefined) return null; // timed out
    return r ? { found: true, name: r.name } : { found: false, name: "" };
  } catch {
    return null;
  }
}

export async function createOrder(req: Request, user: AppUser) {
  const b = await readJson<{ kind?: string; recipient?: string; quantity?: number; expected_price?: number; idempotency_key?: string }>(req);
  const kind: Kind = b.kind === "premium" ? "premium" : "stars";
  const key = String(b.idempotency_key ?? "");
  if (key.length < 8 || key.length > 100) throw new HttpError(400, "bad_request", "Нет ключа запроса");
  const recipient = cleanUsername(b.recipient);
  if (!recipient) throw new HttpError(400, "bad_recipient", "Укажите username Telegram: латиница, цифры и _, от 4 до 32 символов");
  const quantity = Math.floor(Number(b.quantity));

  // A repeat of the same request returns the order already made.
  const { data: existing } = await db().from("fragment_orders").select(COLS).eq("user_id", user.id).eq("idempotency_key", key).maybeSingle();
  if (existing) return { order: dto(existing as Order), created: false };

  await userRate(user, "create", 10);
  const cfg = await getConfig();
  const { cost, price } = priceFor(cfg, kind, quantity);
  if (b.expected_price != null && Math.abs(Number(b.expected_price) - price) > 0.005) {
    throw new HttpError(409, "price_changed", "Цена изменилась, проверьте сумму", { price_usd: price });
  }
  if (user.balance < price) throw new HttpError(402, "insufficient_funds", "Недостаточно средств на балансе");

  const rec = await checkRecipient(kind, recipient, quantity);
  if (rec && !rec.found) {
    throw new HttpError(400, "recipient_not_found", kind === "premium"
      ? `Fragment не нашёл @${recipient} или у него уже есть Premium`
      : `Fragment не нашёл пользователя @${recipient}`);
  }

  let r: { order_id: string; created: boolean };
  try {
    r = await rpc("hm_frag_order_create", {
      p_user_id: user.id, p_idempotency_key: key, p_kind: kind, p_recipient: recipient, p_quantity: quantity,
      p_price_usd: price, p_cost_usd: cost, p_kzt_per_usd: await kztRate(cfg),
      p_pricing: kind === "stars"
        ? { cost_per_star_usd: cfg.stars.cost_per_star_usd, markup_percent: cfg.stars.markup_percent }
        : { cost_usd: cost, markup_percent: cfg.premium.markup_percent },
    });
  } catch (e) {
    const map: Record<string, [number, string]> = {
      insufficient_funds: [402, "Недостаточно средств на балансе"],
      user_blocked: [403, "Аккаунт заблокирован"],
      invalid_request: [400, "Некорректный запрос"],
      invalid_amount: [400, "Некорректная сумма"],
    };
    const code = dbErrorCode(e);
    if (code && map[code]) throw new HttpError(map[code][0], code, map[code][1]);
    throw e;
  }
  if (r.created && rec?.name) await setOrder(r.order_id, { recipient_name: rec.name.slice(0, 64) });
  if (r.created) {
    try { await processOrder(r.order_id); } catch (e) { console.error("fragment process", e); }
  }
  return { order: dto((await getOrder(r.order_id))!), created: r.created };
}

export async function listOrders(user: AppUser) {
  const { data, error } = await db().from("fragment_orders").select(COLS).eq("user_id", user.id)
    .order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return { items: (data as Order[]).map(dto) };
}

export async function getUserOrder(id: string, user: AppUser) {
  let o = await getOrder(id);
  if (!o || o.user_id !== user.id) throw new HttpError(404, "not_found", "Заказ не найден");
  if (["reserved", "sending"].includes(o.status)) {
    const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `frag:poll:${id}`, p_limit: 1, p_window_seconds: 5 });
    if (ok) {
      try { await drive(o); } catch (e) { console.error("fragment drive", e); }
      o = (await getOrder(id))!;
    }
  }
  return dto(o);
}

async function drive(o: Order) {
  if (o.status === "reserved") await processOrder(o.id);
  else if (o.status === "sending") await settle(o);
}

// ------------------------------------------------------- state changes

async function buyerTelegramId(userId: string): Promise<number | null> {
  const { data } = await db().from("users").select("telegram_id").eq("id", userId).maybeSingle();
  return (data?.telegram_id as number) ?? null;
}

async function toManual(o: Order, code: string, message: string, alert = true) {
  const ok = await setOrder(o.id, { status: "manual", lease_until: null, error_code: code, error_message: message.slice(0, 500) }, "processing");
  if (!ok) return;
  await log(o.id, "manual", message);
  if (alert) {
    await notifyAdmins(`⭐ Заказ Fragment ждёт вас: ${what(o)} для @${o.recipient}, $${o.price_usd}.\nПричина: ${message}\nАдмин → Fragment → Заказы.`,
      `frag:${code}`, code === "auto_off" ? 600 : 1800);
  }
}

async function release(o: Order, seconds: number, note?: string) {
  await setOrder(o.id, { status: "reserved", lease_until: new Date(Date.now() + seconds * 1000).toISOString() }, "processing");
  if (note) await log(o.id, "reserved", note);
}

async function refund(o: Order, code: string, message: string, from: string[]) {
  const r = await rpc<{ refunded: boolean }>("hm_frag_order_refund", { p_order_id: o.id, p_code: code, p_message: message, p_from: from });
  if (r.refunded) {
    const tg = await buyerTelegramId(o.user_id);
    if (tg) await notifyUser(tg, `Заказ «${what(o)}» для @${o.recipient} не выполнен: ${message}. $${o.price_usd} вернулись на баланс HolyMarket.`);
  }
  return r.refunded;
}

async function complete(o: Order, from: string[], chainTx: string | null, note: string) {
  try {
    const r = await rpc<{ changed: boolean }>("hm_frag_order_complete", { p_order_id: o.id, p_from: from, p_chain_tx: chainTx, p_note: note });
    if (r.changed) {
      const tg = await buyerTelegramId(o.user_id);
      if (tg) await notifyUser(tg, o.kind === "stars"
        ? `⭐ ${o.quantity} Stars отправлены на @${o.recipient}. Спасибо за покупку в HolyMarket!`
        : `💎 Telegram Premium на ${o.quantity} мес. подарен @${o.recipient}. Спасибо за покупку в HolyMarket!`);
    }
  } catch (e) {
    await logError("complete", "db", `${dbErrorCode(e) ?? (e as Error).message}`, o.id);
    throw e;
  }
}

async function soldToday(kind: Kind): Promise<number> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data } = await db().from("fragment_orders").select("quantity").eq("kind", kind)
    .in("status", ["sending", "completed", "review"]).gte("sent_at", since);
  return (data ?? []).reduce((s, r) => s + (kind === "stars" ? Number(r.quantity) : 1), 0);
}

// ------------------------------------------------------------ jetton

function parseJettonTransfer(payloadB64: string): { units: bigint; dest: string } | null {
  try {
    const s = Cell.fromBase64(payloadB64).beginParse();
    if (s.loadUint(32) !== JETTON_TRANSFER) return null;
    s.loadUintBig(64);
    const units = s.loadCoins();
    const dest = s.loadAddress();
    return { units, dest: dest.toRawString() };
  } catch {
    return null;
  }
}

function ceilUnits(amount: string, scale: number): bigint {
  const [i, f = ""] = amount.split(".");
  const digits = String(scale).length - 1;
  const frac = (f + "0".repeat(digits)).slice(0, digits);
  const rest = f.slice(digits).replace(/0/g, "");
  return BigInt(i || "0") * BigInt(scale) + BigInt(frac || "0") + (rest ? 1n : 0n);
}

// ------------------------------------------------------------ processing

/** Buys the order on Fragment and broadcasts the payment. One worker per order (lease). */
export async function processOrder(id: string): Promise<void> {
  const claimed = await rpc<boolean>("hm_frag_order_claim", { p_order_id: id, p_from: ["reserved"], p_seconds: 120 });
  if (!claimed) return;
  const o = (await getOrder(id))!;
  const cfg = await getConfig();

  if (cfg.auto !== "auto") return await toManual(o, "auto_off", "Автопокупка выключена: купите на fragment.com и отметьте заказ выполненным");
  if (!walletConfigured()) return await toManual(o, "wallet", "Кошелёк магазина не настроен (RENT_WALLET_*)");
  const session = await getSession();
  if (!session) return await toManual(o, "session", "Нет входа в Fragment: войдите в админке (Fragment → Подключение)");
  const status = await getSetting<StatusRec>("fragment.status");
  if (status?.paused) return await toManual(o, "paused", `Автопокупка на паузе: ${status.paused}`);
  const limit = o.kind === "stars" ? cfg.stars.daily_limit : cfg.premium.daily_limit;
  if ((await soldToday(o.kind)) + (o.kind === "stars" ? o.quantity : 1) > limit) {
    return await toManual(o, "daily_limit", `Суточный лимит автопокупки исчерпан (${limit})`);
  }

  const usdt = cfg.pay === "usdt";
  const frag = new FragmentClient(session.cookies);
  try {
    const q = o.kind === "stars"
      ? await frag.quoteStars(o.recipient, o.quantity, usdt ? "usdt_ton" : "ton")
      : await frag.quotePremium(o.recipient, o.quantity, usdt ? "usdt_ton" : "ton");
    const rates = await getRates();
    const amountUsd = usdt ? Number(q.amount) : Number(q.amount) * rates.tonUsd;
    const cap = Math.min(Number(o.cost_usd_est) * (1 + cfg.max_slippage_percent / 100), Number(o.price_usd));
    if (!(amountUsd > 0) || amountUsd > cap) {
      return await toManual(o, "price_cap", `Fragment просит ${q.amount} ${usdt ? "USD₮" : "GRAM"} (≈$${amountUsd.toFixed(2)}), потолок $${cap.toFixed(2)}`);
    }
    const tx = await frag.link(q.reqId, o.kind);
    const me = await walletRaw();
    if (tx.from && rawOf(tx.from) !== me) return await toManual(o, "wallet_mismatch", "Fragment выставил оплату не с кошелька магазина: войдите в Fragment заново");

    const gasOrAmount = BigInt(tx.amount);
    const st = await walletState();
    let payUnits: bigint;
    if (usdt) {
      const jw = await usdtWalletOf(me);
      const dst = rawOf(tx.address);
      if (!jw || !dst || dst !== rawOf(jw.wallet)) return await toManual(o, "bad_tx", "Транзакция Fragment ведёт не на USD₮-кошелёк магазина");
      if (!(gasOrAmount > 0n && gasOrAmount <= MAX_JETTON_GAS)) return await toManual(o, "bad_tx", `Комиссия сети ${Number(gasOrAmount) / NANO} GRAM больше допустимой`);
      const jt = parseJettonTransfer(tx.payload);
      if (!jt) return await toManual(o, "bad_tx", "Не удалось прочитать перевод USD₮ от Fragment");
      if (jt.dest === me) return await toManual(o, "bad_tx", "Перевод USD₮ ведёт обратно на кошелёк магазина");
      const capUnits = ceilUnits(cap.toFixed(6), USDT);
      if (!(jt.units > 0n && jt.units <= capUnits)) return await toManual(o, "price_cap", `Сумма перевода ${Number(jt.units) / USDT} USD₮ выше потолка $${cap.toFixed(2)}`);
      // Fragment shows the USD₮ price either in units of 6 or of 9 decimals; the transfer itself is what is paid.
      const quotes = [ceilUnits(q.amount, USDT), ceilUnits(q.amount, NANO)];
      if (!quotes.some((qu) => qu > 0n && (jt.units > qu ? jt.units - qu : qu - jt.units) <= qu / 100n + BigInt(USDT / 100))) {
        return await toManual(o, "bad_tx", `Сумма перевода ${Number(jt.units) / USDT} USD₮ не совпадает с ценой Fragment ${q.amount}`);
      }
      if (jw.balance < jt.units) {
        await notifyAdmins(`⭐ На кошельке магазина ${Number(jw.balance) / USDT} USD₮, для заказа нужно ${Number(jt.units) / USDT}. Пополните USD₮.`, "frag:wallet_low", 1800);
        return await toManual(o, "wallet_low", `На кошельке ${Number(jw.balance) / USDT} USD₮, нужно ${Number(jt.units) / USDT}`, false);
      }
      if (st.balanceNano < gasOrAmount + FEE_RESERVE) {
        await notifyAdmins(`⭐ На кошельке магазина мало GRAM для комиссии сети (${Number(st.balanceNano) / NANO}). Пополните GRAM.`, "frag:wallet_low", 1800);
        return await toManual(o, "wallet_low", "Не хватает GRAM на комиссию сети", false);
      }
      payUnits = jt.units;
    } else {
      const quoted = ceilUnits(q.amount, NANO);
      const capNano = ceilUnits((cap / rates.tonUsd).toFixed(9), NANO);
      const lim = quoted + quoted / 100n + 10_000_000n < capNano ? quoted + quoted / 100n + 10_000_000n : capNano;
      if (!(gasOrAmount > 0n && gasOrAmount <= lim)) return await toManual(o, "bad_tx", `Сумма транзакции ${Number(gasOrAmount) / NANO} GRAM не совпадает с ценой ${q.amount} GRAM`);
      if (st.balanceNano < gasOrAmount + FEE_RESERVE) {
        await notifyAdmins(`⭐ На кошельке магазина ${Number(st.balanceNano) / NANO} GRAM, для заказа нужно ${Number(gasOrAmount + FEE_RESERVE) / NANO}. Пополните GRAM.`, "frag:wallet_low", 1800);
        return await toManual(o, "wallet_low", `На кошельке ${Number(st.balanceNano) / NANO} GRAM, нужно ${Number(gasOrAmount + FEE_RESERVE) / NANO}`, false);
      }
      payUnits = gasOrAmount;
    }

    const now = Math.floor(Date.now() / 1000);
    const validUntil = tx.validUntil > 0 ? Math.min(now + VALID_FOR, tx.validUntil) : now + VALID_FOR;
    if (validUntil < now + 20) { await release(o, 30, "Транзакция Fragment уже истекает, повторим"); return; }
    const sent = await sendTx(`frag:${o.id}`, {
      validUntil,
      messages: [{ address: tx.address, amount: tx.amount, payload: tx.payload, stateInit: tx.stateInit || null }],
    }, async (seqno, hash) => {
      const ok = await setOrder(o.id, {
        status: "sending", wallet_seqno: seqno, msg_hash: hash, pay_method: cfg.pay, pay_units: payUnits.toString(),
        pay_usd: Number(amountUsd.toFixed(4)), fragment_req_id: q.reqId, recipient_name: q.name || o.recipient_name,
        tx: { address: tx.address, amount: tx.amount, valid_until: validUntil },
        valid_until: new Date(validUntil * 1000).toISOString(), sent_at: new Date().toISOString(), lease_until: null,
      }, "processing");
      if (!ok) throw new WalletError("state_changed", "Заказ изменился до отправки");
    });
    await log(o.id, "sending", `Оплата отправлена: ${usdt ? Number(payUnits) / USDT + " USD₮" : Number(payUnits) / NANO + " GRAM"} (≈$${amountUsd.toFixed(2)})`);
    await confirmOnFragment(frag, tx, sent.boc, o.id);
  } catch (e) {
    await onError(o, e);
  }
}

async function confirmOnFragment(frag: FragmentClient, tx: FragTx, boc: string, id: string) {
  try { await frag.confirm(tx, boc); } catch (e) { await logError("confirm", "fragment", `Подтверждение на Fragment: ${(e as Error).message}`, id); }
}

async function onError(o: Order, e: unknown) {
  const cur = await getOrder(o.id);
  if (!cur || cur.status !== "processing") {
    console.error("fragment: error after state change", e);
    return;
  }
  if (e instanceof FragmentError) {
    await logError("buy", e.kind, e.message, o.id);
    if (e.kind === "recipient") return void await refund(cur, "recipient", e.message, ["processing"]);
    if (e.kind === "session") {
      await setStatus({ ok: false, message: e.message });
      return await toManual(cur, "session", "Вход в Fragment устарел: войдите заново (Админ → Fragment → Подключение)");
    }
    if (e.kind === "kyc") {
      await setStatus({ paused: e.message });
      return await toManual(cur, "kyc", "Fragment требует верификацию (KYC): пройдите её на fragment.com");
    }
    if (e.kind === "temp") {
      if (cur.attempts >= MAX_TEMP_ATTEMPTS) return await toManual(cur, "temp", `${e.message} (попыток: ${cur.attempts})`);
      return await release(cur, 60, `${e.message}, повторим через минуту`);
    }
    return await toManual(cur, "fragment", e.message);
  }
  if (e instanceof WalletError) {
    await logError("wallet", "wallet", e.message, o.id);
    if (e.code === "wallet_busy" || e.code === "tx_expired") return await release(cur, 20);
    return await toManual(cur, "wallet", e.message);
  }
  if (e instanceof TonApiError) {
    await logError("tonapi", "chain", e.message, o.id);
    if (cur.attempts >= MAX_TEMP_ATTEMPTS) return await toManual(cur, "chain", e.message);
    return await release(cur, 60, "Сеть TON не ответила, повторим через минуту");
  }
  if (e instanceof HttpError && e.code === "rate_unavailable") return await release(cur, 60, e.message);
  console.error("fragment: unexpected", e);
  await logError("buy", "error", (e as Error)?.message ?? String(e), o.id);
  await toManual(cur, "error", `Ошибка до оплаты: ${(e as Error)?.message ?? e}`.slice(0, 300));
}

// ------------------------------------------------------- confirmation

interface ChainTx {
  hash: string; utime: number; success: boolean; aborted: boolean;
  in_msg?: { msg_type?: string };
  out_msgs?: { destination?: { address?: string }; value?: number | string }[];
}
interface Trace { transaction: { hash: string; success: boolean; aborted: boolean }; children?: Trace[] }

async function findPayment(o: Order): Promise<ChainTx | null> {
  const me = await walletRaw();
  const r = await tonapi<{ transactions?: ChainTx[] }>(`/v2/blockchain/accounts/${encodeURIComponent(me)}/transactions?limit=40`);
  const dest = rawOf(o.tx!.address);
  const since = o.sent_at ? Math.floor(new Date(o.sent_at).getTime() / 1000) - 120 : 0;
  return (r.transactions ?? []).find((t) =>
    t.utime >= since && t.in_msg?.msg_type === "ext_in_msg" &&
    (t.out_msgs ?? []).some((m) => rawOf(m.destination?.address ?? "") === dest && String(m.value) === o.tx!.amount)
  ) ?? null;
}

/** For a USD₮ payment: true when every transaction of the jetton trace succeeded, null while it is incomplete. */
async function traceOk(hash: string): Promise<boolean | null> {
  let t: Trace;
  try { t = await tonapi<Trace>(`/v2/traces/${encodeURIComponent(hash)}`); } catch (e) {
    if (e instanceof TonApiError && e.status === 404) return null;
    throw e;
  }
  let depth = 0, bad = false;
  const walk = (n: Trace, d: number) => {
    depth = Math.max(depth, d);
    if (!n.transaction.success || n.transaction.aborted) bad = true;
    for (const c of n.children ?? []) walk(c, d + 1);
  };
  walk(t, 1);
  if (bad) return false;
  return depth >= 3 ? true : null; // wallet → our jetton wallet → Fragment's jetton wallet
}

/** Resolves a 'sending' order from the chain. */
export async function settle(o: Order): Promise<void> {
  if (o.status !== "sending" || o.wallet_seqno == null || !o.tx) return;
  const now = Math.floor(Date.now() / 1000);
  const validUntil = o.tx.valid_until;
  const usdt = o.pay_method === "usdt";
  const seqno = await currentSeqno();
  if (seqno > o.wallet_seqno) {
    const t = await findPayment(o);
    if (t) {
      if (!t.success || t.aborted) {
        await setOrder(o.id, { status: "review", error_code: "payment_failed", error_message: "Транзакция оплаты не прошла в сети" }, "sending");
        await log(o.id, "review", `Транзакция ${t.hash} не прошла: проверьте кошелёк, затем верните деньги или повторите`);
        await notifyAdmins(`⭐ Оплата Fragment не прошла: ${what(o)} для @${o.recipient}. Админ → Fragment → Заказы.`, `frag:review:${o.id}`, 86400);
        return;
      }
      if (usdt) {
        const ok = await traceOk(t.hash);
        if (ok === null && now <= validUntil + JETTON_SETTLE) return;
        if (ok !== true) {
          await setOrder(o.id, { status: "review", error_code: "jetton_failed", error_message: "Перевод USD₮ не подтвердился" }, "sending");
          await log(o.id, "review", `Перевод USD₮ (${t.hash}) не подтвердился: проверьте кошелёк`);
          await notifyAdmins(`⭐ Перевод USD₮ на Fragment не подтвердился: ${what(o)} для @${o.recipient}.`, `frag:review:${o.id}`, 86400);
          return;
        }
      }
      await complete(o, ["sending"], t.hash, `Оплачено на Fragment, транзакция ${t.hash}`);
      return;
    }
    if (now > validUntil + JETTON_SETTLE) {
      await setOrder(o.id, { status: "review", error_code: "not_found", error_message: "Оплата не найдена в истории кошелька" }, "sending");
      await log(o.id, "review", "Кошелёк отправил транзакцию, но оплата Fragment в ней не найдена: проверьте кошелёк");
      await notifyAdmins(`⭐ Не нашёл оплату Fragment в кошельке: ${what(o)} для @${o.recipient}. Проверьте заказ.`, `frag:review:${o.id}`, 86400);
    }
    return;
  }
  if (now > validUntil + EXPIRE_GRACE) {
    // The message expired unexecuted: nothing was paid.
    if (o.attempts < 3) {
      const ok = await setOrder(o.id, { status: "reserved", lease_until: null, wallet_seqno: null, msg_hash: null }, "sending");
      if (ok) await log(o.id, "reserved", "Оплата не дошла до сети (сообщение истекло), деньги не списаны: повторим");
    } else {
      await refund(o, "not_sent", "оплата на Fragment не прошла", ["sending"]);
    }
  }
}

/** Cron: drives queued and in-flight orders. */
export async function reconcileFragment(limit = 10) {
  const out = { processed: 0, settled: 0 };
  const now = new Date().toISOString();
  const { data: queued } = await db().from("fragment_orders").select("id, lease_until").eq("status", "reserved")
    .or(`lease_until.is.null,lease_until.lt.${now}`).order("created_at").limit(limit);
  for (const r of queued ?? []) {
    try { await processOrder(r.id as string); out.processed++; } catch (e) { console.error("fragment cron process", e); }
  }
  const { data: sending } = await db().from("fragment_orders").select(COLS).eq("status", "sending").order("sent_at").limit(limit);
  for (const o of (sending ?? []) as Order[]) {
    try { await settle(o); out.settled++; } catch (e) { console.error("fragment cron settle", e); }
  }
  // A stuck lease (worker died mid-processing, nothing signed): back to the queue.
  await db().from("fragment_orders").update({ status: "reserved" }).eq("status", "processing").lt("lease_until", now).is("wallet_seqno", null);
  return out;
}

// ---------------------------------------------------------------- admin

export async function adminOverview() {
  const [cfg, session, status, loginRec] = await Promise.all([
    getConfig(), getSession(), getSetting<StatusRec>("fragment.status"), getSetting<{ expires: number; mode: string; link: string | null }>("fragment.login"),
  ]);
  const sessionRec = await getSetting<SessionRec>("fragment.session");
  const wallet: Record<string, unknown> = { configured: walletConfigured() };
  if (walletConfigured()) {
    try {
      const st = await walletState();
      wallet.address = st.address;
      wallet.gram = Number(st.balanceNano) / NANO;
      const jw = await usdtWalletOf(await walletRaw());
      wallet.usdt = jw ? Number(jw.balance) / USDT : 0;
    } catch (e) { wallet.error = (e as Error).message; }
  }
  const { data: rows } = await db().from("fragment_orders").select("status");
  const counts: Record<string, number> = {};
  for (const r of rows ?? []) counts[r.status as string] = (counts[r.status as string] ?? 0) + 1;
  return {
    config: cfg,
    kzt_auto: (await getRates().catch(() => null))?.kztPerUsd ?? null,
    fragment: {
      logged: !!session, source: session?.source ?? null, saved_at: sessionRec?.saved_at ?? null,
      ok: status?.ok ?? null, checked_at: status?.checked_at ?? null, message: status?.message ?? null, paused: status?.paused ?? null,
      login_pending: loginRec && loginRec.expires > Date.now() ? { mode: loginRec.mode, link: loginRec.link } : null,
    },
    wallet,
    counts,
    sold_today: { stars: await soldToday("stars"), premium: await soldToday("premium") },
  };
}

export async function adminPutSettings(req: Request) {
  const b = await readJson<{ config?: unknown }>(req);
  const c = normConfig(b.config);
  const err = validateConfig(c);
  if (err) throw new HttpError(400, "bad_settings", err);
  await setSetting("fragment.config", c);
  return { config: c };
}

/** Opens the Fragment Stars page with the saved session. */
export async function adminCheck() {
  const s = await getSession();
  if (!s) {
    await setStatus({ ok: false, message: "Нет входа в Fragment" });
    return { ok: false, message: "Нет входа в Fragment" };
  }
  try {
    await new FragmentClient(s.cookies).open();
    await setStatus({ ok: true, message: "Вход в Fragment работает" });
    return { ok: true, message: "Вход в Fragment работает" };
  } catch (e) {
    const msg = (e as Error).message;
    await setStatus({ ok: false, message: msg });
    await logError("check", e instanceof FragmentError ? e.kind : "error", msg);
    return { ok: false, message: msg };
  }
}

export async function adminLoginStart(req: Request) {
  if (!walletConfigured()) throw new HttpError(503, "wallet", "Сначала настройте кошелёк магазина (RENT_WALLET_*)");
  const b = await readJson<{ phone?: string }>(req);
  try {
    const { state, link } = await loginStart(String(b.phone ?? ""));
    await setSetting("fragment.login", { enc: await encryptJson(state), expires: Date.now() + 5 * 60_000, mode: state.mode, link });
    return { mode: state.mode, link };
  } catch (e) {
    const msg = (e as Error).message;
    await logError("login", "login", msg);
    throw new HttpError(502, "login_failed", msg);
  }
}

export async function adminLoginPoll() {
  const rec = await getSetting<{ enc: string; expires: number; mode: string; link: string | null }>("fragment.login");
  if (!rec?.enc || rec.expires < Date.now()) return { status: "expired", message: "Запрос на вход устарел, начните заново" };
  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: "frag:login:poll", p_limit: 1, p_window_seconds: 2 });
  if (!ok) return { status: "pending" };
  const state = (await decryptJson<LoginState>(rec.enc))!;
  try {
    const r = await loginPoll(state);
    if (r.status === "pending") {
      await setSetting("fragment.login", { ...rec, enc: await encryptJson(state) });
      return { status: "pending" };
    }
    await setSetting("fragment.session", { enc: await encryptJson(r.cookies), saved_at: new Date().toISOString(), source: "login" });
    await db().from("app_settings").delete().eq("key", "fragment.login");
    await setStatus({ ok: true, message: "Вход в Fragment выполнен", paused: null });
    // Orders that stopped for the expired login go back to the queue.
    const { data: back } = await db().from("fragment_orders").update({ status: "reserved", lease_until: null, error_code: null, error_message: null })
      .eq("status", "manual").in("error_code", ["session", "paused"]).select("id");
    return { status: "done", requeued: (back ?? []).length };
  } catch (e) {
    await db().from("app_settings").delete().eq("key", "fragment.login");
    const msg = (e as Error).message;
    await logError("login", "login", msg);
    return { status: "error", message: msg };
  }
}

export async function adminLogout() {
  await db().from("app_settings").delete().in("key", ["fragment.session", "fragment.login"]);
  await setStatus({ ok: false, message: "Вход в Fragment удалён" });
  return { ok: true };
}

export async function adminResume() {
  await setStatus({ paused: null });
  const { data } = await db().from("fragment_orders").update({ status: "reserved", lease_until: null, error_code: null, error_message: null })
    .eq("status", "manual").in("error_code", ["paused", "kyc", "session", "temp", "wallet_low", "auto_off", "chain"]).select("id");
  return { ok: true, requeued: (data ?? []).length };
}

export async function adminOrders(url: URL) {
  const status = url.searchParams.get("status") ?? "";
  let q = db().from("fragment_orders").select(`${COLS}, users(telegram_id, username, first_name)`).order("created_at", { ascending: false }).limit(100);
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) throw error;
  return {
    items: (data ?? []).map((r) => {
      const o = r as unknown as Order & { users: { telegram_id: number; username: string | null; first_name: string | null } | null };
      return {
        ...dto(o), user: o.users, cost_usd: o.pay_usd != null ? Number(o.pay_usd) : null, cost_usd_est: Number(o.cost_usd_est),
        profit_usd: o.status === "completed" && o.pay_usd != null ? Number((Number(o.price_usd) - Number(o.pay_usd)).toFixed(2)) : null,
        pay_method: o.pay_method, error_code: o.error_code, error_message: o.error_message, admin_note: o.admin_note,
        chain_tx: o.chain_tx, attempts: o.attempts,
      };
    }),
  };
}

export async function adminOrderDetail(id: string) {
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  const { data: events } = await db().from("fragment_order_events").select("status, note, created_at").eq("order_id", id).order("id");
  const { data: u } = await db().from("users").select("telegram_id, username, first_name").eq("id", o.user_id).maybeSingle();
  return {
    ...dto(o), user: u, cost_usd: o.pay_usd != null ? Number(o.pay_usd) : null, cost_usd_est: Number(o.cost_usd_est),
    pay_method: o.pay_method, pay_units: o.pay_units, error_code: o.error_code, error_message: o.error_message,
    admin_note: o.admin_note, chain_tx: o.chain_tx, attempts: o.attempts, events: events ?? [],
  };
}

export async function adminOrderAction(id: string, action: string, req: Request, admin: AppUser) {
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  const b = await readJson<{ note?: string }>(req).catch(() => ({} as { note?: string }));
  const note = String(b.note ?? "").slice(0, 300);
  const who = admin.username ? `@${admin.username}` : String(admin.telegram_id);
  if (action === "retry") {
    if (o.status !== "manual") throw new HttpError(409, "bad_state", "Повторить можно только заказ, ожидающий администратора");
    await setOrder(id, { status: "reserved", lease_until: null, error_code: null, error_message: null }, "manual");
    await log(id, "reserved", `Повтор автопокупки (${who})`);
    try { await processOrder(id); } catch (e) { console.error("fragment retry", e); }
  } else if (action === "complete") {
    if (!["manual", "review"].includes(o.status)) throw new HttpError(409, "bad_state", "Отметить выполненным можно заказ, ожидающий администратора или на проверке");
    if (note) await setOrder(id, { admin_note: note });
    await complete(o, ["manual", "review"], null, `Выполнено вручную (${who})${note ? ": " + note : ""}`);
  } else if (action === "refund") {
    if (!["manual", "review", "reserved"].includes(o.status)) throw new HttpError(409, "bad_state", "Этот заказ вернуть нельзя");
    await refund(o, "admin", note || "отменён администратором", ["manual", "review", "reserved"]);
  } else if (action === "check") {
    if (o.status === "sending") await settle(o);
  } else {
    throw new HttpError(400, "bad_action", "Неизвестное действие");
  }
  return await adminOrderDetail(id);
}

export async function adminEvents(url: URL) {
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 100)));
  const { data, error } = await db().from("fragment_order_events")
    .select("id, status, note, created_at, fragment_orders(id, kind, quantity, recipient)").order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  return { items: data ?? [] };
}

export async function adminErrors() {
  const { data, error } = await db().from("fragment_api_errors").select("id, method, error_kind, message, order_id, created_at")
    .order("id", { ascending: false }).limit(100);
  if (error) throw error;
  return { items: data ?? [] };
}

// exported for tests
export const _internal = { parseJettonTransfer, ceilUnits, normConfig, validateConfig };
