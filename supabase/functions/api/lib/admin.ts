// Admin routes. Access: Telegram ids listed in ADMIN_TELEGRAM_IDS.

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import { asHttp, LztError, lzt, lztProfile, lztProfileState } from "./lzt.ts";
import { costRub, type LztItem } from "./mapper.ts";
import { getRates, rubToUsd, type Rates } from "./fx.ts";
import { normalizeRule, type PricingRule, validateRule } from "./pricing.ts";
import { advanceOrder, pricingRule, reconcileAll } from "./purchase.ts";
import type { AppUser } from "./auth.ts";
import { liabilities } from "./deposits.ts";

const PAGE = 30;

export async function overview() {
  const now = new Date();
  const day = new Date(now.getTime() - 86400_000).toISOString();
  const month = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const all = new Date(0).toISOString();
  const end = new Date(now.getTime() + 60_000).toISOString();
  const [d, m, a] = await Promise.all([
    rpc("hm_account_stats", { p_from: day, p_to: end }),
    rpc("hm_account_stats", { p_from: month, p_to: end }),
    rpc("hm_account_stats", { p_from: all, p_to: end }),
  ]);
  const { count: errors24h } = await db().from("lzt_api_errors").select("id", { count: "exact", head: true }).gte("created_at", day);

  let lztAccount: Record<string, unknown> | null = null;
  let lztError: string | null = null;
  try {
    const p = await lztProfile(true);
    lztAccount = lztDto(p, await getRates().catch(() => null));
  } catch (e) {
    lztError = (e as Error).message;
  }
  const owed = await liabilities();
  const { count: unmatched } = await db().from("chain_payments").select("id", { count: "exact", head: true }).eq("status", "unmatched");
  return {
    stats: { day: d, month: m, all: a }, errors24h: errors24h ?? 0, lzt: lztAccount, lztError,
    funds: { owedUsd: owed, unmatchedPayments: unmatched ?? 0 },
  };
}

// The LZT account itself holds RUB (see purchase.ts); the admin sees it in USD
// too, with the RUB figure kept for topping it up on the LZT site.
function lztDto(p: { username: string; balance: string; hold: string; currency: string }, rates: Rates | null) {
  const usd = (v: string) => (rates && Number.isFinite(Number(v)) ? Math.round(rubToUsd(Number(v), rates) * 100) / 100 : null);
  return {
    username: p.username, balance: p.balance, hold: p.hold, currency: p.currency, currencyOk: p.currency === "rub",
    balanceUsd: usd(p.balance), holdUsd: usd(p.hold), rubPerUsd: rates?.rubPerUsd ?? null,
  };
}

// LZT.Market has no API method that adds money to the account balance (the
// /invoice methods bill *other* LZT users, /balance/transfer moves money out).
// So the admin tops it up on the LZT site; the Mini App shows the live
// balance, how much the shop needs, and opens the LZT deposit page.
export const DEFAULT_LZT_DEPOSIT_URL = "https://lzt.market/balance/deposit";
const LZT_HOSTS = /^(?:[a-z0-9-]+\.)*(?:lzt\.market|lolz\.live|zelenka\.guru)$/i;

export async function lztBalance() {
  const [state, rates, owed, alerts, inflight] = await Promise.all([
    lztProfileState(true).catch((e) => e as Error),
    getRates().catch(() => null),
    liabilities(),
    getSetting<{ lowBalanceUsd?: number; depositUrl?: string }>("lzt.alerts"),
    db().from("account_orders").select("lzt_cost").in("status", ["reserved", "processing", "pending_verification"]),
  ]);
  const owedUsd = Number(owed);
  const inflightRub = (inflight.data ?? []).reduce((s, r) => s + Number(r.lzt_cost ?? 0), 0);
  const base = {
    owedUsd,
    inflightRub,
    lowBalanceUsd: Number(alerts?.lowBalanceUsd ?? 10),
    depositUrl: alerts?.depositUrl || DEFAULT_LZT_DEPOSIT_URL,
    rubPerUsd: rates?.rubPerUsd ?? null,
  };
  if (state instanceof Error) return { ...base, lzt: null, error: state.message, stale: false, checkedAt: null };
  const dto = lztDto(state.profile, rates);
  // To cover every buyer balance in full, LZT should hold at least what the shop owes.
  const needUsd = dto.balanceUsd == null ? null : Math.max(0, Math.round((owedUsd - dto.balanceUsd) * 100) / 100);
  return {
    ...base,
    lzt: dto,
    error: null,
    stale: state.stale,
    checkedAt: state.stale ? state.cachedAt : new Date().toISOString(),
    needUsd,
    needRub: needUsd != null && rates ? Math.ceil(needUsd * rates.rubPerUsd) : null,
  };
}

export async function setLztDepositUrl(req: Request, user: AppUser) {
  const body = await readJson<{ depositUrl?: unknown }>(req);
  const raw = String(body.depositUrl ?? "").trim();
  let url = "";
  if (raw) {
    let u: URL;
    try { u = new URL(raw); } catch { throw new HttpError(400, "bad_request", "Некорректная ссылка"); }
    if (u.protocol !== "https:" || !LZT_HOSTS.test(u.hostname)) {
      throw new HttpError(400, "bad_request", "Ссылка должна вести на сайт LZT.Market (https)");
    }
    url = u.toString();
  }
  const cur = (await getSetting<Record<string, unknown>>("lzt.alerts")) ?? {};
  const next = { ...cur, depositUrl: url || undefined };
  const { error } = await db().from("app_settings").upsert({
    key: "lzt.alerts", value: next, updated_at: new Date().toISOString(), updated_by: user.telegram_id,
  });
  if (error) throw error;
  return { depositUrl: url || DEFAULT_LZT_DEPOSIT_URL };
}

const LZT_CURRENCIES = new Set(["rub", "uah", "kzt", "byn", "usd", "eur", "gbp", "cny", "try", "jpy", "brl"]);

/** Changes the currency of the marketplace's LZT account (PUT /me). */
export async function setLztCurrency(req: Request) {
  const body = await readJson<{ currency?: unknown }>(req);
  const currency = String(body.currency ?? "").toLowerCase();
  if (!LZT_CURRENCIES.has(currency)) throw new HttpError(400, "bad_request", "Неизвестная валюта");
  try {
    await lzt("/me", { method: "PUT", body: { user: { currency } }, waitForSlotMs: 5000 });
  } catch (e) {
    if (e instanceof LztError && e.kind === "http" && e.status && e.status < 500 && e.status !== 404) {
      throw new HttpError(409, "lzt_rejected", `LZT.Market отказал: ${e.errors[0] ?? `HTTP ${e.status}`}`);
    }
    asHttp(e);
  }
  // Re-read the profile: report what LZT actually has now, not what we asked for.
  const p = await lztProfile(true);
  if (p.currency !== currency) {
    throw new HttpError(502, "upstream", `LZT.Market не сменил валюту: сейчас ${p.currency.toUpperCase()}`);
  }
  // Card availability (canBuyItem) depends on our LZT balance: drop cached lots.
  await db().from("lzt_cache").delete().like("key", "item:%");
  return { lzt: lztDto(p, await getRates().catch(() => null)) };
}

export async function listOrders(url: URL) {
  const sp = url.searchParams;
  const page = intParam(sp.get("page"), { min: 1, max: 10000 }) ?? 1;
  let q = db().from("account_orders")
    .select("id,lzt_item_id,title,category,status,cost_amount,price_amount,profit_amount,error_code,error_message,attempts,created_at,completed_at,refunded_at,users!inner(telegram_id,username,first_name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  const status = sp.get("status");
  if (status) q = q.eq("status", status);
  const item = intParam(sp.get("item"));
  if (item) q = q.eq("lzt_item_id", item);
  const { data, error, count } = await q;
  if (error) throw error;
  return { orders: data, page, hasNextPage: (count ?? 0) > page * PAGE, total: count };
}

export async function orderDetail(id: string) {
  const { data: o, error } = await db().from("account_orders")
    .select("id,lzt_item_id,title,category,status,cost_amount,price_amount,profit_amount,pricing_rule,error_code,error_message,attempts,lzt_buyer,item_snapshot,created_at,completed_at,refunded_at,users(telegram_id,username,first_name)")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  const { data: events } = await db().from("account_order_events").select("status,note,created_at").eq("order_id", id).order("id");
  const { data: errors } = await db().from("lzt_api_errors").select("id,method,endpoint,http_status,error_kind,message,created_at").eq("order_id", id).order("id");
  return { order: o, events, errors };
}

export async function reconcile(id: string) {
  const o = await advanceOrder(id);
  return { status: o.status };
}

export async function reconcileEverything() {
  return await reconcileAll(20);
}

export async function listErrors(url: URL) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 10000 }) ?? 1;
  const { data, error, count } = await db().from("lzt_api_errors")
    .select("id,method,endpoint,http_status,error_kind,message,response_body,order_id,created_at", { count: "exact" })
    .order("id", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (error) throw error;
  return { errors: data, page, hasNextPage: (count ?? 0) > page * PAGE, total: count };
}

export async function getSettings() {
  return { pricing: await pricingRule() };
}

export async function putSettings(req: Request, admin: AppUser) {
  const body = await readJson<{ pricing?: Partial<PricingRule> }>(req);
  const rule = normalizeRule(body.pricing);
  const err = validateRule(rule);
  if (err) throw new HttpError(400, "invalid_settings", err);
  const { error } = await db().from("app_settings").upsert({
    key: "accounts.pricing", value: rule, updated_at: new Date().toISOString(), updated_by: admin.telegram_id,
  });
  if (error) throw error;
  return { pricing: rule };
}

export async function listHidden() {
  const { data, error } = await db().from("account_hidden_items").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) throw error;
  return { hidden: data };
}

export async function hide(req: Request, admin: AppUser) {
  const body = await readJson<{ itemId?: unknown; reason?: unknown }>(req);
  const itemId = Number(body.itemId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) throw new HttpError(400, "bad_request", "Некорректный id лота");
  let title: string | null = null;
  try {
    const r = await lzt<{ item?: LztItem }>(`/${itemId}`);
    title = r.item?.title ? String(r.item.title) : null;
  } catch { /* hiding must work even if LZT is down or the lot is gone */ }
  const { error } = await db().from("account_hidden_items").upsert({
    lzt_item_id: itemId, title, reason: body.reason ? String(body.reason).slice(0, 300) : null, hidden_by: admin.telegram_id,
  });
  if (error) throw error;
  await db().from("lzt_cache").delete().eq("key", `item:${itemId}`);
  return { ok: true };
}

export async function unhide(itemId: number) {
  const { error } = await db().from("account_hidden_items").delete().eq("lzt_item_id", itemId);
  if (error) throw error;
  return { ok: true };
}

export async function findUsers(url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim().replace(/^@/, "");
  let query = db().from("users").select("id,telegram_id,username,first_name,last_name,balance,is_blocked,created_at")
    .order("created_at", { ascending: false }).limit(30);
  if (q) {
    if (/^\d+$/.test(q)) query = query.eq("telegram_id", Number(q));
    else query = query.ilike("username", `%${q.replace(/[%_]/g, "")}%`);
  }
  const { data, error } = await query;
  if (error) throw error;
  return { users: data };
}

export async function adjustBalance(req: Request, userId: string, admin: AppUser) {
  const body = await readJson<{ amount?: unknown; comment?: unknown; idempotencyKey?: unknown }>(req);
  const amount = Math.round(Number(body.amount) * 100) / 100;
  const key = String(body.idempotencyKey ?? "");
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 10_000_000) throw new HttpError(400, "bad_request", "Некорректная сумма");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, "bad_request", "Некорректный ключ запроса");
  try {
    return await rpc("hm_admin_adjust_balance", {
      p_user_id: userId, p_amount: amount, p_comment: body.comment ? String(body.comment).slice(0, 300) : "Корректировка администратором",
      p_admin_telegram_id: admin.telegram_id, p_idempotency_key: `admin:${key}`,
    });
  } catch (e) {
    const c = dbErrorCode(e);
    if (c === "insufficient_funds") throw new HttpError(409, "insufficient_funds", "Баланс не может стать отрицательным");
    if (c === "user_not_found") throw new HttpError(404, "not_found", "Пользователь не найден");
    throw e;
  }
}

/** Admin preview of a lot: LZT cost vs our price (to check the markup). */
export async function lotPreview(itemId: number) {
  try {
    const r = await lzt<{ item?: LztItem }>(`/${itemId}`);
    const rub = costRub(r.item ?? {});
    const cost = rub == null ? null : Math.round(rubToUsd(rub, await getRates()) * 100) / 100;
    return { itemId, title: r.item?.title ?? null, cost, costRub: rub, state: r.item?.item_state ?? null, origin: r.item?.item_origin ?? null };
  } catch (e) {
    asHttp(e);
  }
}
