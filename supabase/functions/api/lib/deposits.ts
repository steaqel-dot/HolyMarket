// Balance top-ups in TON and USD₮ (TON network) to the shop's own wallet.
//
//  1. The buyer links a wallet through TON Connect (ownership: ton_proof).
//  2. POST /deposits: amount in USD -> invoice with a unique code, coin
//     amount at the current rate (locked for INVOICE_TTL), and ready TON
//     Connect messages. The buyer signs the transfer in their own wallet.
//  3. The scanner reads incoming transfers of the shop address (tonapi,
//     read-only) and calls hm_deposit_apply_payment, which credits the USD
//     balance in one DB transaction, at most once per blockchain transfer.
//  The client never reports a payment: only the blockchain does.

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import type { AppUser } from "./auth.ts";
import { notifyAdmins } from "./notify.ts";
import {
  type Asset, DECIMALS, formatUnits, friendly, incomingTransfers, issueProofPayload, rateUsd, rawOf, TonApiError,
  tonTransferMessage, type TonProof, transferLink, usdtTransferMessage, usdtWalletOf, verifyTonProof,
} from "./ton.ts";
import { getRates } from "./fx.ts";

const INVOICE_TTL_MIN = 30;
const ASSETS: Asset[] = ["usdt", "ton"];

export interface DepositConfig {
  address: string | null;   // shop wallet, raw form
  minUsd: number;
  maxUsd: number;
}

export async function depositConfig(): Promise<DepositConfig> {
  const v = (await getSetting<Partial<DepositConfig>>("deposits.config")) ?? {};
  return {
    address: v.address ? rawOf(v.address) : null,
    minUsd: Number.isFinite(Number(v.minUsd)) && Number(v.minUsd) > 0 ? Number(v.minUsd) : 1,
    maxUsd: Number.isFinite(Number(v.maxUsd)) && Number(v.maxUsd) > 0 ? Number(v.maxUsd) : 10_000,
  };
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return "HM" + Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join("");
}
export function extractCode(comment: string | null): string | null {
  const m = (comment ?? "").toUpperCase().match(/HM[A-HJ-NP-Z2-9]{8}/);
  return m ? m[0] : null;
}

async function linkedWallet(userId: string) {
  const { data } = await db().from("ton_wallets").select("address_raw,address_friendly,verified_at").eq("user_id", userId).maybeSingle();
  return data;
}

// ------------------------------------------------------------- wallet

export async function walletInfo(user: AppUser) {
  const cfg = await depositConfig();
  const w = await linkedWallet(user.id);
  return {
    enabled: !!cfg.address,
    minUsd: cfg.minUsd,
    maxUsd: cfg.maxUsd,
    assets: ASSETS,
    shopAddress: cfg.address ? friendly(cfg.address) : null,
    wallet: w ? { address: w.address_friendly, raw: w.address_raw, linkedAt: w.verified_at } : null,
  };
}

export async function proofPayload(user: AppUser) {
  return { payload: await issueProofPayload(user.id) };
}

export async function linkWallet(req: Request, user: AppUser) {
  const b = await readJson<{ address?: string; stateInit?: string; proof?: TonProof }>(req);
  if (!b.address || !b.stateInit || !b.proof) throw new HttpError(400, "bad_request", "Нет данных подключения кошелька");
  const raw = await verifyTonProof({ userId: user.id, address: b.address, stateInit: b.stateInit, proof: b.proof });
  const { data: other } = await db().from("ton_wallets").select("user_id").eq("address_raw", raw).maybeSingle();
  if (other && other.user_id !== user.id) throw new HttpError(409, "wallet_taken", "Этот кошелёк уже привязан к другому аккаунту");
  const { error } = await db().from("ton_wallets").upsert({
    user_id: user.id, address_raw: raw, address_friendly: friendly(raw), verified_at: new Date().toISOString(),
  });
  if (error) {
    if ((error as { code?: string }).code === "23505") throw new HttpError(409, "wallet_taken", "Этот кошелёк уже привязан к другому аккаунту");
    throw error;
  }
  return await walletInfo(user);
}

export async function unlinkWallet(user: AppUser) {
  await db().from("ton_wallets").delete().eq("user_id", user.id);
  return await walletInfo(user);
}

// ----------------------------------------------------------- invoices

function invoiceDto(i: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const asset = i.asset as Asset;
  const units = BigInt(String(i.amount_units));
  return {
    id: i.id,
    code: i.code,
    asset,
    fiat: i.fiat ?? "USD",
    amountUsd: Number(i.amount_usd),
    amountCoin: formatUnits(units, asset),
    rateUsd: Number(i.rate_usd),
    status: i.status,
    expiresAt: i.expires_at,
    paidAt: i.paid_at,
    creditedUsd: Number(i.credited_usd ?? 0),
    payTo: friendly(String(i.pay_to_raw)),
    link: transferLink(asset, String(i.pay_to_raw), units, String(i.code)),
    createdAt: i.created_at,
    ...extra,
  };
}

export async function createInvoice(req: Request, user: AppUser) {
  const b = await readJson<{ asset?: string; amountUsd?: unknown; idempotencyKey?: unknown }>(req);
  const asset = String(b.asset) as Asset;
  if (!ASSETS.includes(asset)) throw new HttpError(400, "bad_request", "Неизвестная монета");
  const key = String(b.idempotencyKey ?? "");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, "bad_request", "Некорректный ключ запроса");
  if (user.is_blocked) throw new HttpError(403, "blocked", "Операции для вашего аккаунта ограничены");

  const cfg = await depositConfig();
  if (!cfg.address) throw new HttpError(503, "deposits_disabled", "Пополнение пока не настроено");
  const amountUsd = Math.round(Number(b.amountUsd) * 100) / 100;
  if (!Number.isFinite(amountUsd) || amountUsd < cfg.minUsd || amountUsd > cfg.maxUsd) {
    throw new HttpError(400, "bad_amount", `Сумма от $${cfg.minUsd} до $${cfg.maxUsd}`);
  }

  // A repeated request returns the invoice created for this key.
  const { data: existing } = await db().from("deposit_invoices").select("*").eq("user_id", user.id).eq("idempotency_key", key).maybeSingle();
  if (existing) return await invoiceWithMessages(existing, user);

  // USD₮ is 1:1; TON at the cached TON/USD rate (fx.ts throws 503 if none).
  const rate = rateUsd(asset, asset === "ton" ? (await getRates()).tonUsd : 1);
  // Coin amount, rounded up to 0.001 TON / 0.01 USD₮.
  const step = asset === "ton" ? 1_000_000n : 10_000n;
  const exact = BigInt(Math.ceil((amountUsd / rate) * 10 ** DECIMALS[asset]));
  const units = ((exact + step - 1n) / step) * step;
  const lockedRate = amountUsd / (Number(units) / 10 ** DECIMALS[asset]); // USD per coin actually charged

  const w = await linkedWallet(user.id);
  let invoiceId: string;
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await rpc<{ invoice_id: string }>("hm_deposit_create", {
        p_user_id: user.id, p_idempotency_key: key, p_code: newCode(), p_asset: asset,
        p_amount_usd: amountUsd, p_amount_units: units.toString(), p_rate_usd: Number(lockedRate.toFixed(6)),
        p_pay_to_raw: cfg.address, p_from_address_raw: w?.address_raw ?? null,
        p_expires_at: new Date(Date.now() + INVOICE_TTL_MIN * 60_000).toISOString(),
      });
      invoiceId = r.invoice_id;
      break;
    } catch (e) {
      const c = dbErrorCode(e);
      if (c === "too_many_invoices") throw new HttpError(429, "too_many_invoices", "Слишком много неоплаченных счетов, оплатите или дождитесь истечения");
      if (c === "user_blocked") throw new HttpError(403, "blocked", "Операции для вашего аккаунта ограничены");
      if (attempt < 3 && /duplicate|unique/i.test(c ?? "")) continue; // code collision: retry with a new code
      throw e;
    }
  }
  const { data: inv } = await db().from("deposit_invoices").select("*").eq("id", invoiceId).single();
  return await invoiceWithMessages(inv!, user);
}

/** Adds TON Connect messages for the linked wallet. */
async function invoiceWithMessages(inv: Record<string, unknown>, user: AppUser) {
  const asset = inv.asset as Asset;
  const units = BigInt(String(inv.amount_units));
  const w = await linkedWallet(user.id);
  let messages: unknown[] | null = null;
  let messagesError: string | null = null;
  if (inv.status === "pending" && w) {
    if (asset === "ton") {
      messages = [tonTransferMessage(String(inv.pay_to_raw), units, String(inv.code))];
    } else {
      try {
        const jw = await usdtWalletOf(w.address_raw);
        if (!jw) messagesError = "В подключённом кошельке нет USD₮";
        else if (jw.balance < units) messagesError = `В кошельке недостаточно USD₮: есть ${formatUnits(jw.balance, "usdt")}`;
        else messages = [usdtTransferMessage(jw.wallet, w.address_raw, String(inv.pay_to_raw), units, String(inv.code))];
      } catch (e) {
        if (!(e instanceof TonApiError)) throw e;
        messagesError = "Не удалось проверить кошелёк, попробуйте ещё раз";
      }
    }
  }
  return {
    invoice: invoiceDto(inv, {
      tonconnect: messages ? { validUntil: Math.floor(new Date(String(inv.expires_at)).getTime() / 1000), messages } : null,
      tonconnectError: messagesError,
    }),
  };
}

export async function getInvoice(id: string, user: AppUser) {
  const { data: inv } = await db().from("deposit_invoices").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!inv) throw new HttpError(404, "not_found", "Счёт не найден");
  if (inv.status === "pending") {
    await scanDeposits({ throttle: true }).catch((e) => console.error("scan", e));
    const { data: fresh } = await db().from("deposit_invoices").select("*").eq("id", id).single();
    return { invoice: invoiceDto(fresh!) };
  }
  return { invoice: invoiceDto(inv) };
}

export async function listInvoices(user: AppUser) {
  const { data, error } = await db().from("deposit_invoices").select("*").eq("user_id", user.id)
    .order("created_at", { ascending: false }).limit(30);
  if (error) throw error;
  return { invoices: (data ?? []).map((i) => invoiceDto(i)) };
}

// ------------------------------------------------------------ scanner

interface ScanState { lastLt?: string; address?: string }

/**
 * Reads new incoming transfers of the shop wallet and credits them.
 * `throttle`: skip when another scan ran in the last few seconds (user polling).
 */
export async function scanDeposits(opts: { throttle?: boolean } = {}): Promise<{ seen: number; credited: number; skipped?: string }> {
  const cfg = await depositConfig();
  if (!cfg.address) return { seen: 0, credited: 0, skipped: "not_configured" };
  if (opts.throttle) {
    const ok = await rpc<boolean>("hm_rate_take", { p_bucket: "ton:scan", p_limit: 1, p_window_seconds: 4 });
    if (!ok) return { seen: 0, credited: 0, skipped: "throttled" };
  }
  await rpc("hm_deposit_expire", {});

  const state = ((await getSetting<ScanState>("deposits.scan")) ?? {}) as ScanState;
  // A different shop address starts from scratch.
  const since = state.address === cfg.address && state.lastLt ? BigInt(state.lastLt) : null;
  const { transfers, maxLt, pendingMinLt } = await incomingTransfers(cfg.address, since);

  // First scan of this address: remember where the history ends, credit
  // nothing (old transfers were not paid against our invoices).
  if (since === null) {
    const start = pendingMinLt !== null ? pendingMinLt - 1n : maxLt;
    await db().from("app_settings").upsert({
      key: "deposits.scan", value: { address: cfg.address, ...(start !== null ? { lastLt: start.toString() } : {}) },
      updated_at: new Date().toISOString(),
    });
    if (start !== null) return { seen: 0, credited: 0, skipped: "initialized" };
  }

  const rates: Partial<Record<Asset, number | null>> = {};
  const rateFor = async (a: Asset) => {
    if (!(a in rates)) rates[a] = a === "usdt" ? 1 : await getRates().then((r) => rateUsd(a, r.tonUsd)).catch(() => null);
    return rates[a] ?? null;
  };

  let credited = 0;
  // Oldest first so the ledger follows blockchain order.
  for (const t of [...transfers].sort((x, y) => (x.lt < y.lt ? -1 : 1))) {
    const code = extractCode(t.comment);
    // Dust without a code (spam) is not worth an admin's attention.
    const dust = t.asset === "ton" ? t.amountUnits < 50_000_000n : t.amountUnits < 500_000n;
    if (!code && dust) continue;
    const r = await rpc<{ status: string; duplicate: boolean; credited_usd?: number; user_id?: string }>("hm_deposit_apply_payment", {
      p_tx_key: t.txKey, p_asset: t.asset, p_amount_units: t.amountUnits.toString(), p_from_raw: t.fromRaw,
      p_comment: t.comment, p_code: code, p_lt: t.lt.toString(), p_occurred_at: new Date(t.timestamp * 1000).toISOString(),
      p_current_rate: await rateFor(t.asset),
    });
    if (r.duplicate) continue;
    if (r.status === "credited") {
      credited++;
    } else if (r.status === "unmatched") {
      await notifyAdmins(
        `HolyMarket: входящий платёж ${formatUnits(t.amountUnits, t.asset)} ${t.asset.toUpperCase()} не сопоставлен со счётом ` +
          `(комментарий: ${t.comment ? `«${t.comment.slice(0, 60)}»` : "нет"}). Зачислите его вручную в админке → Платежи.`,
      );
    }
  }

  // Never move the cursor past a transfer that is still in progress.
  let next = since;
  if (maxLt !== null) next = pendingMinLt !== null && pendingMinLt - 1n < maxLt ? pendingMinLt - 1n : maxLt;
  if (next !== null && (since === null || next > since)) {
    await db().from("app_settings").upsert({ key: "deposits.scan", value: { lastLt: next.toString(), address: cfg.address }, updated_at: new Date().toISOString() });
  } else if (state.address !== cfg.address) {
    await db().from("app_settings").upsert({ key: "deposits.scan", value: { address: cfg.address }, updated_at: new Date().toISOString() });
  }
  return { seen: transfers.length, credited };
}

// -------------------------------------------------------------- admin

export async function adminGetConfig() {
  const cfg = await depositConfig();
  const alerts = (await getSetting<{ lowBalanceUsd?: number }>("lzt.alerts")) ?? {};
  return {
    deposits: { address: cfg.address ? friendly(cfg.address) : "", minUsd: cfg.minUsd, maxUsd: cfg.maxUsd },
    alerts: { lowBalanceUsd: Number(alerts.lowBalanceUsd ?? 10) },
  };
}

export async function adminPutConfig(req: Request, admin: AppUser) {
  const b = await readJson<{ deposits?: { address?: string; minUsd?: unknown; maxUsd?: unknown }; alerts?: { lowBalanceUsd?: unknown } }>(req);
  const now = new Date().toISOString();
  if (b.deposits) {
    const addr = (b.deposits.address ?? "").trim();
    const raw = addr ? rawOf(addr) : null;
    if (addr && !raw) throw new HttpError(400, "bad_address", "Некорректный адрес TON-кошелька");
    const minUsd = Number(b.deposits.minUsd), maxUsd = Number(b.deposits.maxUsd);
    if (!Number.isFinite(minUsd) || minUsd < 0.1 || !Number.isFinite(maxUsd) || maxUsd < minUsd || maxUsd > 10_000_000) {
      throw new HttpError(400, "bad_amount", "Проверьте минимальную и максимальную сумму пополнения");
    }
    const { error } = await db().from("app_settings").upsert({
      key: "deposits.config", value: { address: raw, minUsd, maxUsd }, updated_at: now, updated_by: admin.telegram_id,
    });
    if (error) throw error;
  }
  if (b.alerts) {
    const low = Number(b.alerts.lowBalanceUsd);
    if (!Number.isFinite(low) || low < 0) throw new HttpError(400, "bad_amount", "Некорректный порог");
    const { error } = await db().from("app_settings").upsert({
      key: "lzt.alerts", value: { ...((await getSetting<Record<string, unknown>>("lzt.alerts")) ?? {}), lowBalanceUsd: low },
      updated_at: now, updated_by: admin.telegram_id,
    });
    if (error) throw error;
  }
  return await adminGetConfig();
}

export async function adminPayments(url: URL) {
  const status = url.searchParams.get("status");
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 10000 }) ?? 1;
  let q = db().from("chain_payments")
    .select("id,tx_key,asset,amount_units,from_address_raw,comment,code,status,note,fiat,credited_usd,occurred_at,created_at,resolved_at,users(telegram_id,username,first_name)", { count: "exact" })
    .order("id", { ascending: false }).range((page - 1) * 30, page * 30 - 1);
  if (status) q = q.eq("status", status);
  const { data, error, count } = await q;
  if (error) throw error;
  const { data: invoices } = await db().from("deposit_invoices")
    .select("id,code,asset,fiat,amount_usd,amount_units,status,credited_usd,created_at,paid_at,users(telegram_id,username,first_name)")
    .order("created_at", { ascending: false }).limit(30);
  return {
    payments: (data ?? []).map((p) => ({
      ...p,
      amount: formatUnits(BigInt(String(p.amount_units)), p.asset as Asset),
      from: p.from_address_raw ? friendly(p.from_address_raw) : null,
      txHash: String(p.tx_key).split(":").slice(1).join(":"),
    })),
    invoices: (invoices ?? []).map((i) => ({ ...i, amount: formatUnits(BigInt(String(i.amount_units)), i.asset as Asset) })),
    page, hasNextPage: (count ?? 0) > page * 30,
  };
}

export async function adminCreditPayment(req: Request, paymentId: number, admin: AppUser) {
  const b = await readJson<{ telegramId?: unknown; amountUsd?: unknown; comment?: unknown }>(req);
  const tg = Number(b.telegramId);
  const amount = Math.round(Number(b.amountUsd) * 100) / 100;
  if (!Number.isSafeInteger(tg) || tg <= 0) throw new HttpError(400, "bad_request", "Укажите Telegram ID покупателя");
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) throw new HttpError(400, "bad_amount", "Некорректная сумма");
  const { data: u } = await db().from("users").select("id").eq("telegram_id", tg).maybeSingle();
  if (!u) throw new HttpError(404, "not_found", "Пользователь с таким Telegram ID не найден");
  try {
    return await rpc("hm_deposit_manual_credit", {
      p_payment_id: paymentId, p_user_id: u.id, p_amount_usd: amount, p_admin_telegram_id: admin.telegram_id,
      p_comment: b.comment ? String(b.comment).slice(0, 300) : null,
    });
  } catch (e) {
    const c = dbErrorCode(e);
    if (c === "payment_already_resolved") throw new HttpError(409, "resolved", "Платёж уже обработан");
    if (c === "payment_not_found") throw new HttpError(404, "not_found", "Платёж не найден");
    throw e;
  }
}

export async function adminIgnorePayment(req: Request, paymentId: number, admin: AppUser) {
  const b = await readJson<{ note?: unknown }>(req);
  const ok = await rpc<boolean | null>("hm_deposit_ignore", { p_payment_id: paymentId, p_admin_telegram_id: admin.telegram_id, p_note: b.note ? String(b.note).slice(0, 300) : null });
  if (!ok) throw new HttpError(409, "resolved", "Платёж уже обработан");
  return { ok: true };
}

/** Money owed to buyers vs. what is on the LZT account. */
export async function liabilities(): Promise<number> {
  const { data } = await db().rpc("hm_total_user_balance");
  return Number(data ?? 0);
}
