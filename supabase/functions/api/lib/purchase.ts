// Purchase flow for LZT.Market lots.
//
//  1. Re-read the lot from LZT (no cache): state, origin, price, canBuyItem.
//  2. Recompute our price; if it differs from what the user confirmed → 409.
//  3. hm_account_reserve: order row + balance debit in one DB transaction,
//     idempotent per (user, idempotency key); a lot can be in flight once.
//  4. POST /{item_id}/fast-buy with the LZT price we reserved for, repeating
//     on "retry_request" as the LZT docs require.
//  5. Success → encrypt credentials, order `completed`.
//     Definite failure → check on LZT that the lot was not bought by us,
//     then refund. Unknown outcome (timeout, 5xx) → `pending_verification`;
//     the order is re-checked on LZT later and only then completed or refunded.

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError } from "./http.ts";
import { encryptJson } from "./crypto.ts";
import { LztError, lzt, lztProfile } from "./lzt.ts";
import { costRub, extractCredentials, type LztItem, snapshotOf, toDetail } from "./mapper.ts";
import { DEFAULT_RULE, normalizeRule, type PricingRule, priceFor } from "./pricing.ts";
import { fmtUsd, getRates, rubToUsd } from "./fx.ts";
import type { PriceCtx } from "./mapper.ts";
import { notifyAdmins } from "./notify.ts";

const BUY_RETRY_WINDOW_MS = Number(Deno.env.get("LZT_BUY_RETRY_WINDOW_MS") ?? 40_000);   // keep well under the Edge Function wall-clock limit
const LEASE_SECONDS = 120;
const AMBIGUOUS_GRACE_MS = 3 * 60_000; // wait before refunding after an unknown outcome
const STALE_RESERVED_MS = 2 * 60_000;

export interface OrderRow {
  id: string;
  user_id: string;
  lzt_item_id: number;
  status: "reserved" | "processing" | "pending_verification" | "completed" | "refunded";
  cost_amount: number;   // USD, for accounting
  price_amount: number;  // USD, what the buyer paid
  lzt_cost: number;      // RUB, what fast-buy pays from the RUB LZT account
  attempts: number;
  last_attempt_at: string | null;
  updated_at: string;
  created_at: string;
  error_code: string | null;
}

export async function pricingRule(): Promise<PricingRule> {
  return normalizeRule((await getSetting("accounts.pricing")) ?? DEFAULT_RULE);
}

export async function priceCtx(): Promise<PriceCtx> {
  const [rule, rates] = await Promise.all([pricingRule(), getRates()]);
  return { rule, rates };
}

export async function isHidden(itemId: number): Promise<boolean> {
  const { data } = await db().from("account_hidden_items").select("lzt_item_id").eq("lzt_item_id", itemId).maybeSingle();
  return !!data;
}

async function loadOrder(id: string): Promise<OrderRow> {
  const { data, error } = await db().from("account_orders")
    .select("id,user_id,lzt_item_id,status,cost_amount,price_amount,lzt_cost,attempts,last_attempt_at,updated_at,created_at,error_code")
    .eq("id", id).single();
  if (error) throw error;
  return data as OrderRow;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------- entry

export interface PurchaseInput {
  userId: string;
  itemId: number;
  expectedPrice: number;
  idempotencyKey: string;
}

export async function purchase(input: PurchaseInput): Promise<{ orderId: string; status: string }> {
  // A repeated request (double tap, network retry) returns the existing order.
  const { data: existing } = await db().from("account_orders").select("id,status,lzt_item_id")
    .eq("user_id", input.userId).eq("idempotency_key", input.idempotencyKey).maybeSingle();
  if (existing) {
    if (Number(existing.lzt_item_id) !== input.itemId) {
      throw new HttpError(409, "idempotency_conflict", "Ключ запроса уже использован для другого лота");
    }
    const o = await advanceOrder(existing.id);
    return { orderId: o.id, status: o.status };
  }

  if (await isHidden(input.itemId)) throw new HttpError(404, "not_found", "Предложение недоступно");

  // The LZT account must operate in RUB: fast-buy takes the price in the
  // account currency, and LZT only reports lot prices in RUB (rub_price). The
  // shop itself accounts in USD; the RUB cost is converted at the cached rate.
  let profile;
  try {
    profile = await lztProfile();
  } catch (e) {
    throw lztToHttp(e);
  }
  if (profile.currency && profile.currency !== "rub") {
    throw new HttpError(503, "lzt_currency", "Покупки временно недоступны: валюта аккаунта LZT.Market должна быть RUB");
  }

  // 1. Fresh lot data.
  let raw: { item?: LztItem; canBuyItem?: boolean; cannotBuyItemError?: unknown };
  try {
    raw = await lzt(`/${input.itemId}`, { waitForSlotMs: 5000 });
  } catch (e) {
    throw lztToHttp(e);
  }
  const ctx = await priceCtx();
  const rule = ctx.rule;
  const detail = toDetail(raw, ctx);
  if (!detail) throw new HttpError(404, "not_found", "Предложение недоступно");
  if (!detail.available) throw new HttpError(409, "unavailable", detail.unavailableReason ?? "Лот недоступен");
  const cost = costRub(raw.item!)!;              // RUB, paid to LZT
  const costUsd = rubToUsd(cost, ctx.rates);
  const price = priceFor(costUsd, rule);         // USD, paid by the buyer

  // 2. Price check (in cents).
  if (Math.round(price * 100) !== Math.round(input.expectedPrice * 100)) {
    throw new HttpError(409, "price_changed", "Цена изменилась", { price });
  }

  // 2b. The shop's LZT balance must cover the lot. LZT has no API to top it
  // up, so the admin keeps it funded; refuse before touching the buyer's money.
  let lztBalance = Number(profile.balance);
  if (!(lztBalance >= cost)) {
    try { lztBalance = Number((await lztProfile(true)).balance); } catch { /* keep cached value */ }
  }
  if (!(lztBalance >= cost)) {
    await notifyAdmins(
      `HolyMarket: покупка лота #${input.itemId} не состоялась — на балансе LZT.Market ` +
        `${fmtUsd(rubToUsd(lztBalance || 0, ctx.rates))} (${lztBalance} ₽ на LZT), а лот стоит ${fmtUsd(costUsd)} (${cost} ₽). ` +
        `Не хватает ${Math.ceil((cost - (lztBalance || 0)) * 100) / 100} ₽. Пополните баланс LZT.`,
      "lzt-insufficient", 600,
    );
    throw new HttpError(503, "lzt_funds", "Покупка временно недоступна, попробуйте позже");
  }

  // 3. Reserve funds.
  let reserved: { order_id: string; created: boolean };
  try {
    reserved = await rpc("hm_account_reserve", {
      p_user_id: input.userId,
      p_idempotency_key: input.idempotencyKey,
      p_lzt_item_id: input.itemId,
      p_category: detail.category,
      p_category_id: Number(raw.item!.category_id) || null,
      p_title: detail.title,
      p_snapshot: snapshotOf(detail),
      p_cost: Math.round(costUsd * 100) / 100,
      p_price: price,
      p_pricing_rule: rule,
      p_lzt_cost: cost,
      p_fx_rate: ctx.rates.rubPerUsd,
    });
  } catch (e) {
    const code = dbErrorCode(e);
    if (code === "insufficient_funds") throw new HttpError(402, "insufficient_funds", "Недостаточно средств на балансе", { price });
    if (code === "item_busy") throw new HttpError(409, "item_busy", "Этот лот уже покупают");
    if (code === "user_blocked") throw new HttpError(403, "blocked", "Покупки для вашего аккаунта ограничены");
    if (code === "invalid_idempotency_key") throw new HttpError(400, "bad_request", "Некорректный ключ запроса");
    throw e;
  }

  const o = await advanceOrder(reserved.order_id);
  return { orderId: o.id, status: o.status };
}

function lztToHttp(e: unknown): HttpError | unknown {
  if (e instanceof LztError) {
    if (e.kind === "http" && e.status === 404) return new HttpError(404, "not_found", "Предложение не найдено или снято с продажи");
    if (e.kind === "unavailable" || e.kind === "timeout") return new HttpError(503, "lzt_down", "LZT.Market сейчас не отвечает, попробуйте через минуту");
    if (e.kind === "rate_limited") return new HttpError(503, "busy", "Маркет перегружен, повторите через несколько секунд");
    if (e.kind === "config" || (e.kind === "http" && e.status === 401)) return new HttpError(503, "not_configured", "Интеграция с LZT.Market не настроена");
    return new HttpError(502, "upstream", "LZT.Market временно недоступен, попробуйте позже");
  }
  return e;
}

// ------------------------------------------------- state machine

/**
 * Moves an unfinished order forward if nobody else is working on it.
 * Safe to call from the purchase request, status polling, cron or admin.
 */
export async function advanceOrder(orderId: string): Promise<OrderRow> {
  const { data: leased } = await db().rpc("hm_account_lease", { p_order_id: orderId, p_seconds: LEASE_SECONDS });
  if (!leased?.id) return await loadOrder(orderId); // finished, or another worker holds it
  const order = leased as OrderRow;
  try {
    if (order.status === "reserved") {
      const age = Date.now() - new Date(order.created_at).getTime();
      // A reserved order is normally driven by its purchase request right
      // away. If that request died before sending anything to LZT the order
      // stays reserved; nothing was sent, so it is safe to refund.
      if (order.attempts === 0 && age > STALE_RESERVED_MS) {
        await refund(order, "abandoned", "Покупка прервана до обращения к LZT.Market");
      } else {
        await executeBuy(order);
      }
    } else {
      await verify(order);
    }
  } catch (e) {
    console.error("advanceOrder", orderId, e);
  } finally {
    await db().rpc("hm_account_release", { p_order_id: orderId });
  }
  return await loadOrder(orderId);
}

async function executeBuy(order: OrderRow) {
  const ok = await rpc<boolean>("hm_account_mark_processing", { p_order_id: order.id });
  if (!ok) return;

  const deadline = Date.now() + BUY_RETRY_WINDOW_MS;
  let lastError: unknown = null;
  while (true) {
    try {
      const res = await lzt<{ status?: string; item?: LztItem }>(`/${order.lzt_item_id}/fast-buy`, {
        method: "POST",
        body: { price: Number(order.lzt_cost) },
        timeoutMs: Number(Deno.env.get("LZT_BUY_TIMEOUT_MS") ?? 30_000),
        waitForSlotMs: 8_000,
        orderId: order.id,
      });
      await complete(order, res.item ?? null);
      return;
    } catch (e) {
      if (e instanceof LztError && e.has("retry_request") && Date.now() < deadline) {
        await sleep(1500);
        continue;
      }
      lastError = e;
      break;
    }
  }

  const e = lastError;
  if (e instanceof LztError && (e.kind === "config" || (e.kind === "rate_limited" && e.status === null))) {
    // Never left our server.
    await refund(order, e.kind, e.kind === "config" ? "Интеграция не настроена" : "Маркет перегружен, средства возвращены");
    return;
  }
  if (e instanceof LztError && e.has("retry_request")) {
    // LZT kept asking to retry: the lot was not bought, but check before refunding.
    await rpc("hm_account_mark_pending", { p_order_id: order.id, p_code: "retry_timeout", p_message: "LZT.Market не завершил проверку лота" });
    await verify(await loadOrder(order.id), true);
    return;
  }
  if (e instanceof LztError && !e.ambiguous) {
    // Definite rejection (sold, price changed, not enough money on LZT...).
    await rpc("hm_account_mark_pending", { p_order_id: order.id, p_code: "rejected", p_message: e.message });
    await verify(await loadOrder(order.id), true, humanReason(e));
    return;
  }
  // Timeout / network / 5xx: outcome unknown. Do not refund blindly.
  const msg = e instanceof Error ? e.message : String(e);
  await rpc("hm_account_mark_pending", { p_order_id: order.id, p_code: "unknown_outcome", p_message: msg });
}

/**
 * Determines on LZT whether the lot belongs to us now.
 * `definitive`: the last buy call was rejected, so an active lot means it was
 * not bought and can be refunded immediately.
 */
async function verify(order: OrderRow, definitive = false, reason?: string) {
  let raw: { item?: LztItem };
  try {
    raw = await lzt(`/${order.lzt_item_id}`, { waitForSlotMs: 5000, orderId: order.id });
  } catch (e) {
    if (e instanceof LztError && e.kind === "http" && e.status === 404) {
      // A buyer can always open a lot they bought; 404 means it is gone.
      await refund(order, "not_found", "Лот удалён продавцом");
      return;
    }
    return; // stay pending, try again later
  }
  const item = raw.item ?? {};
  const profile = await lztProfile();
  const buyer = item.buyer as { user_id?: number; visitorIsBuyer?: boolean } | undefined;
  const boughtByUs = !!buyer && (buyer.visitorIsBuyer === true || Number(buyer.user_id) === profile.user_id);

  if (boughtByUs) {
    await complete(order, item);
    return;
  }
  const state = String(item.item_state ?? "");
  const soldToOther = !!buyer?.user_id || (state !== "" && state !== "active");
  const lastTouch = new Date(order.last_attempt_at ?? order.created_at).getTime();
  const graceOver = Date.now() - lastTouch > AMBIGUOUS_GRACE_MS;

  if (soldToOther) {
    await refund(order, "sold", "Лот купил другой покупатель");
  } else if (definitive || graceOver) {
    await refund(order, definitive ? "rejected" : "not_bought", reason ?? "Покупка не состоялась");
  }
  // otherwise: unknown outcome, still inside the grace period; check later
}

async function complete(order: OrderRow, item: LztItem | null) {
  let creds = item ? extractCredentials(item) : null;
  if (!creds) {
    // fast-buy normally returns loginData; if not, read the lot as its owner.
    try {
      const r = await lzt<{ item?: LztItem }>(`/${order.lzt_item_id}`, { waitForSlotMs: 5000, orderId: order.id });
      creds = extractCredentials(r.item ?? {});
      item = r.item ?? item;
    } catch { /* credentials can be fetched later from «Мои покупки» */ }
  }
  const buyer = item?.buyer
    ? { user_id: item.buyer.user_id ?? null, operation_date: item.buyer.operation_date ?? null, item_state: item.item_state ?? null }
    : { item_state: item?.item_state ?? null };
  await rpc("hm_account_complete", {
    p_order_id: order.id,
    p_credentials_enc: creds ? await encryptJson(creds) : null,
    p_lzt_buyer: buyer,
  });
  await checkLowLztBalance();
}

/** Alerts the admins when the LZT working balance falls below the threshold. */
async function checkLowLztBalance() {
  try {
    const alerts = (await getSetting<{ lowBalanceUsd?: number }>("lzt.alerts")) ?? {};
    const threshold = Number(alerts.lowBalanceUsd ?? 10);
    if (!(threshold > 0)) return;
    const [p, rates] = await Promise.all([lztProfile(true), getRates()]);
    const bal = Number(p.balance);
    const balUsd = rubToUsd(bal, rates);
    if (Number.isFinite(bal) && balUsd < threshold) {
      await notifyAdmins(`HolyMarket: на балансе LZT.Market осталось ${fmtUsd(balUsd)} (${bal} ₽ на LZT, порог ${fmtUsd(threshold)}). Пополните баланс, чтобы покупки не останавливались.`, "lzt-low", 3 * 3600);
    }
  } catch (e) {
    console.error("low balance check", e);
  }
}

async function refund(order: OrderRow, code: string, message: string) {
  await rpc("hm_account_refund", { p_order_id: order.id, p_code: code, p_message: message });
}

function humanReason(e: LztError): string {
  const t = e.errors.join(" ").toLowerCase();
  if (t.includes("sold")) return "Лот уже продан";
  if (t.includes("price")) return "Цена лота изменилась у продавца";
  if (t.includes("money") || t.includes("средств")) return "Покупка временно недоступна";
  if (t.includes("not found")) return "Лот не найден";
  return e.errors[0] ?? "LZT.Market отклонил покупку";
}

/** Called by cron / admin: drives every unfinished order. */
export async function reconcileAll(limit = 20): Promise<{ checked: number }> {
  const { data } = await db().from("account_orders").select("id")
    .in("status", ["reserved", "processing", "pending_verification"])
    .order("updated_at", { ascending: true }).limit(limit);
  for (const row of data ?? []) await advanceOrder(row.id);
  return { checked: data?.length ?? 0 };
}
