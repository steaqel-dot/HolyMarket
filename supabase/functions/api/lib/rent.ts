// Rent of Telegram anonymous numbers, usernames and gifts through Marketapp.
//
// Flow of an order (see the migration for the states):
//   1. quote   — /v1/rent/{nft}/pay/ builds the TON transaction; its amounts
//                are the purchase cost. The buyer's price = cost + markup.
//   2. create  — the price is computed again on the server from a fresh
//                transaction; the buyer's money is reserved atomically.
//   3. send    — the rent wallet signs and broadcasts the transaction.
//   4. confirm — the order completes only when /v1/rent/my-rented/ shows the
//                NFT with its end time. If the transaction cannot have been
//                applied (validUntil passed, seqno did not move) the reserve
//                is refunded; anything unclear goes to admin review.
//
// NFT addresses never reach the client: items are referred to by a hash id.

import { db, dbErrorCode, getSetting, rpc } from "./db.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import type { AppUser } from "./auth.ts";
import { getRates } from "./fx.ts";
import { ceilCents, normalizeRule, type PricingRule, priceFor, validateRule } from "./pricing.ts";
import { notifyAdmins, notifyUser } from "./notify.ts";
import { tonapi } from "./ton.ts";
import { Address } from "npm:@ton/core@0.60.1";
import {
  CATEGORIES, listForRent, logRentError, ma, maConfigured, MaError, myRented, type RentCategory, type RentedItem,
  type RentItem, type TonTx, txTotalNano, validTx,
} from "./marketapp.ts";
import { currentSeqno, sendTx, walletConfigured, WalletError, walletState } from "./rentwallet.ts";

const DAY = 86_400;
const NANO = 1_000_000_000;
/** Network fee the rent wallet pays on top of the transaction amounts (estimate). */
const FEE_NANO = 20_000_000n;
/** A broadcast transaction not confirmed by Marketapp after this goes to review. */
const CONFIRM_TIMEOUT_MS = 15 * 60_000;
/** An order that could not be sent for this long is refunded. */
const RESERVE_TIMEOUT_MS = 10 * 60_000;

export const LABELS: Record<RentCategory, string> = {
  numbers: "Анонимные номера",
  usernames: "Аренда юзернеймов",
  gifts: "Аренда подарков",
};

/** What happens when the rent ends — shown before paying and in reminders. */
export const AFTER_END: Record<RentCategory, string> = {
  numbers:
    "Когда аренда закончится, номер вернётся владельцу: коды входа на него больше не будут приходить. Если к номеру привязан аккаунт Telegram, заранее смените в нём номер, иначе вы можете потерять доступ к аккаунту.",
  usernames: "Когда аренда закончится, юзернейм вернётся владельцу и будет откреплён от вашего аккаунта или канала.",
  gifts: "Когда аренда закончится, подарок вернётся владельцу и пропадёт из вашего профиля Telegram.",
};

// ------------------------------------------------------------ settings

interface CategoryConfig { enabled: boolean; min_days: number | null; max_days: number | null }
export interface RentConfig { categories: Record<RentCategory, CategoryConfig>; catalog_ttl_seconds: number }

function normConfig(v: unknown): RentConfig {
  const o = (v ?? {}) as Partial<RentConfig>;
  const cats = {} as Record<RentCategory, CategoryConfig>;
  for (const c of CATEGORIES) {
    const x = (o.categories?.[c] ?? {}) as Partial<CategoryConfig>;
    const n = (y: unknown) => (typeof y === "number" && Number.isFinite(y) && y > 0 ? Math.floor(y) : null);
    cats[c] = { enabled: !!x.enabled, min_days: n(x.min_days), max_days: n(x.max_days) };
  }
  const ttl = Number(o.catalog_ttl_seconds);
  return { categories: cats, catalog_ttl_seconds: Number.isFinite(ttl) ? Math.min(Math.max(Math.floor(ttl), 15), 3600) : 60 };
}

export async function getConfig(): Promise<RentConfig> {
  return normConfig(await getSetting("rent.config"));
}

async function getPricing(): Promise<Record<RentCategory, PricingRule>> {
  const v = ((await getSetting("rent.pricing")) ?? {}) as Record<string, unknown>;
  const out = {} as Record<RentCategory, PricingRule>;
  for (const c of CATEGORIES) out[c] = normalizeRule(v[c] ?? { markup_percent: 15, min_markup: 0.5, max_markup: 100 });
  return out;
}

function isCategory(v: unknown): v is RentCategory {
  return typeof v === "string" && (CATEGORIES as string[]).includes(v);
}

function cleanError(e: unknown): string {
  if (e instanceof MaError) {
    if (e.kind === "config") return "Аренда ещё не настроена";
    if (e.kind === "timeout" || e.kind === "network") return "Сервис аренды сейчас не отвечает, попробуйте через минуту";
    if (e.kind === "rate_limited") return "Слишком много запросов, попробуйте через минуту";
    if (e.status === 401 || e.status === 403) return "Поставщик временно недоступен";
    // Marketapp's one-time activation rule for a new API wallet: not the
    // buyer's business, and the text is internal English.
    if (/rent any nft manually first/i.test(e.message)) return "Аренда временно недоступна, попробуйте позже";
    // Buyers must not see the supplier's name.
    if (/marketapp|tonapi|getgems|fragment/i.test(e.message)) return "Не удалось выполнить операцию с арендой, попробуйте позже";
    return e.message.slice(0, 200);
  }
  return "Не удалось выполнить операцию";
}

function toHttp(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (e instanceof MaError) {
    const st = e.kind === "rate_limited" ? 429 : e.kind === "config" ? 503 : e.status && e.status >= 400 && e.status < 500 ? 409 : 503;
    return new HttpError(st, `marketapp_${e.kind}`, cleanError(e));
  }
  if (e instanceof WalletError) return new HttpError(503, e.code, "Оплата аренды временно недоступна");
  return new HttpError(500, "internal", "Внутренняя ошибка");
}

// --------------------------------------------------------- item ids & cache

async function itemId(nft: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rent:${nft}`)));
  return [...h.slice(0, 10)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface CachedItem { category: RentCategory; item: RentItem; image: string | null }

async function cacheGet<T>(key: string): Promise<T | null> {
  const { data } = await db().from("lzt_cache").select("payload, expires_at").eq("key", key).maybeSingle();
  if (!data || new Date(data.expires_at).getTime() < Date.now()) return null;
  return data.payload as T;
}

async function cachePut(rows: { key: string; payload: unknown; ttl: number }[]) {
  if (!rows.length) return;
  await db().from("lzt_cache").upsert(rows.map((r) => ({
    key: r.key, payload: r.payload as Record<string, unknown>, expires_at: new Date(Date.now() + r.ttl * 1000).toISOString(),
  })));
}

/** Preview images of NFTs (tonapi); missing images are fine. */
async function images(addresses: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  if (!addresses.length) return out;
  try {
    const r = await tonapi<{ nft_items: { address: string; previews?: { resolution: string; url: string }[] }[] }>(
      "/v2/nfts/_bulk", { method: "POST", body: { account_ids: addresses }, timeoutMs: 6000 },
    );
    const byRaw = new Map<string, string | null>();
    for (const n of r.nft_items ?? []) {
      const p = n.previews ?? [];
      const best = p.find((x) => x.resolution === "500x500") ?? p.find((x) => x.resolution === "100x100") ?? p[0];
      byRaw.set(n.address, best?.url ?? null);
    }
    for (const a of addresses) {
      let raw = a;
      try { raw = Address.parse(a).toRawString(); } catch { /* keep */ }
      out[a] = byRaw.get(raw) ?? byRaw.get(a) ?? null;
    }
  } catch (e) {
    console.error("rent images:", (e as Error).message);
  }
  return out;
}

// --------------------------------------------------------------- pricing

function nanoToUsd(nano: bigint, tonUsd: number): number {
  return Number(nano) / NANO * tonUsd;
}

function dayBounds(item: Pick<RentItem, "min_duration" | "max_duration">, cfg: CategoryConfig) {
  let min = Math.max(1, Math.ceil((item.min_duration || DAY) / DAY));
  let max = Math.max(min, Math.floor((item.max_duration || item.min_duration || DAY) / DAY));
  if (cfg.min_days) min = Math.max(min, cfg.min_days);
  if (cfg.max_days) max = Math.min(max, cfg.max_days);
  return { min, max, ok: min <= max };
}

interface ItemDto {
  id: string;
  category: RentCategory;
  name: string;
  image: string | null;
  attributes: { name: string; value: string }[];
  min_days: number;
  max_days: number;
  per_day_usd: number;
  from_usd: number;
  approx: boolean;
  cost_per_day_usd?: number;
}

function attrs(item: RentItem) {
  return (item.attributes ?? []).filter((a) => a && a.trait_type && a.value !== undefined && a.value !== null && a.value !== "")
    .slice(0, 8).map((a) => ({ name: String(a.trait_type).slice(0, 40), value: String(a.value).slice(0, 80) }));
}

function itemDto(id: string, c: CachedItem, cfg: CategoryConfig, rule: PricingRule, tonUsd: number, admin: boolean): ItemDto | null {
  const b = dayBounds(c.item, cfg);
  if (!b.ok) return null;
  let perDayNano: bigint;
  try { perDayNano = BigInt(c.item.price_per_day); } catch { return null; }
  if (perDayNano <= 0n) return null;
  const perDayCost = nanoToUsd(perDayNano, tonUsd);
  const fromCost = nanoToUsd(perDayNano * BigInt(b.min) + FEE_NANO, tonUsd);
  const dto: ItemDto = {
    id, category: c.category, name: c.item.nft_name, image: c.image, attributes: attrs(c.item),
    min_days: b.min, max_days: b.max,
    per_day_usd: ceilCents(perDayCost * (1 + rule.markup_percent / 100)),
    from_usd: priceFor(fromCost, rule),
    approx: (c.item.discount_per_day ?? 0) > 0,
  };
  if (admin) dto.cost_per_day_usd = Number(perDayCost.toFixed(4));
  return dto;
}

// ---------------------------------------------------------------- public

export async function meta() {
  const cfg = await getConfig();
  return {
    categories: CATEGORIES.map((c) => ({ slug: c, title: LABELS[c], enabled: cfg.categories[c].enabled, after_end: AFTER_END[c] })),
    available: maConfigured() && walletConfigured(),
  };
}

const SORTS = new Set(["price_per_day", "min_price", "recently_touch", "duration_desc", "duration_asc"]);

export async function catalog(url: URL, user: AppUser, admin = false) {
  const category = url.searchParams.get("category");
  if (!isCategory(category)) throw new HttpError(400, "bad_category", "Неизвестная категория");
  const cfg = await getConfig();
  if (!cfg.categories[category].enabled && !(admin && user.isAdmin)) throw new HttpError(404, "category_disabled", "Категория сейчас недоступна");
  const sort = SORTS.has(url.searchParams.get("sort") ?? "") ? url.searchParams.get("sort")! : "price_per_day";
  const cursor = (url.searchParams.get("cursor") ?? "").slice(0, 300) || null;

  const listKey = `rent:list:${category}:${sort}:${cursor ?? ""}`;
  type ListPayload = { cursor: string | null; ids: string[] };
  let page = await cacheGet<ListPayload>(listKey);
  let stale = false;
  if (!page) {
    try {
      const r = await listForRent(category, { cursor, sort_by: sort, limit: 30 });
      const items = (r.items ?? []).filter((i) => i && i.nft_address && !i.is_sellable_during_rent);
      const imgs = await images(items.map((i) => i.nft_address));
      const ids: string[] = [];
      const rows: { key: string; payload: unknown; ttl: number }[] = [];
      for (const it of items) {
        const id = await itemId(it.nft_address);
        ids.push(id);
        rows.push({ key: `rent:item:${id}`, payload: { category, item: it, image: imgs[it.nft_address] ?? null } satisfies CachedItem, ttl: 6 * 3600 });
      }
      page = { cursor: r.cursor && r.cursor !== cursor && items.length ? r.cursor : null, ids };
      rows.push({ key: listKey, payload: page, ttl: cfg.catalog_ttl_seconds });
      rows.push({ key: `rent:stale:${listKey}`, payload: page, ttl: 6 * 3600 });
      await cachePut(rows);
    } catch (e) {
      page = await cacheGet<ListPayload>(`rent:stale:${listKey}`);
      if (!page) throw toHttp(e);
      stale = true;
    }
  }

  const [rates, pricing] = await Promise.all([getRates(), getPricing()]);
  const { data: rows } = page.ids.length
    ? await db().from("lzt_cache").select("key, payload").in("key", page.ids.map((i) => `rent:item:${i}`))
    : { data: [] as { key: string; payload: unknown }[] };
  const byKey = new Map((rows ?? []).map((r) => [r.key as string, r.payload as CachedItem]));

  // Items already rented through the shop or being paid for are not offered.
  const busy = new Set<string>();
  const addrs = [...byKey.values()].map((c) => c.item.nft_address);
  if (addrs.length) {
    const [{ data: r1 }, { data: r2 }] = await Promise.all([
      db().from("rentals").select("nft_address").eq("status", "active").in("nft_address", addrs),
      db().from("rent_orders").select("nft_address").in("status", ["reserved", "sending", "sent", "review"]).in("nft_address", addrs),
    ]);
    for (const r of [...(r1 ?? []), ...(r2 ?? [])]) busy.add(r.nft_address as string);
  }

  const items: ItemDto[] = [];
  for (const id of page.ids) {
    const c = byKey.get(`rent:item:${id}`);
    if (!c || busy.has(c.item.nft_address)) continue;
    const dto = itemDto(id, c, cfg.categories[category], pricing[category], rates.tonUsd, admin && user.isAdmin);
    if (dto) items.push(dto);
  }
  return { category, title: LABELS[category], after_end: AFTER_END[category], items, cursor: page.cursor, stale };
}

async function loadItem(id: string): Promise<CachedItem> {
  if (!/^[0-9a-f]{20}$/.test(id)) throw new HttpError(400, "bad_item", "Неверная позиция");
  const c = await cacheGet<CachedItem>(`rent:item:${id}`);
  if (!c) throw new HttpError(410, "item_expired", "Позиция устарела, обновите каталог");
  return c;
}

export async function itemDetail(id: string) {
  const c = await loadItem(id);
  const [cfg, pricing, rates] = await Promise.all([getConfig(), getPricing(), getRates()]);
  if (!cfg.categories[c.category].enabled) throw new HttpError(404, "category_disabled", "Категория сейчас недоступна");
  const dto = itemDto(id, c, cfg.categories[c.category], pricing[c.category], rates.tonUsd, false);
  if (!dto) throw new HttpError(410, "item_unavailable", "Позиция недоступна");
  return { ...dto, title: LABELS[c.category], after_end: AFTER_END[c.category] };
}

// ----------------------------------------------------------------- quote

interface Quote { tx: TonTx; costNano: bigint; costUsd: number; priceUsd: number; tonUsd: number; rule: PricingRule }

async function buildQuote(category: RentCategory, nft: string, kind: "rent" | "extend", days: number, pricePerDay: string, orderId?: string): Promise<Quote> {
  const path = kind === "rent" ? `/v1/rent/${encodeURIComponent(nft)}/pay/` : `/v1/rent/${encodeURIComponent(nft)}/extend/`;
  const body = kind === "rent"
    ? { duration: days * DAY, price_per_day: pricePerDay, sale_during_rent: false }
    : { duration: days * DAY, price_per_day: pricePerDay };
  const r = await ma<{ transaction?: unknown }>(path, { method: "POST", body, orderId });
  if (!validTx(r.transaction)) {
    await logRentError("parse", path, "Marketapp вернул транзакцию неожиданного вида", orderId);
    throw new HttpError(502, "bad_supplier_tx", "Поставщик вернул некорректные данные оплаты");
  }
  const tx = r.transaction;
  const costNano = txTotalNano(tx) + FEE_NANO;
  // Sanity: the transaction must not cost more than twice the listed price.
  const listed = BigInt(pricePerDay) * BigInt(days);
  if (listed > 0n && txTotalNano(tx) > listed * 2n + 1_000_000_000n) {
    await logRentError("parse", path, `Сумма транзакции ${txTotalNano(tx)} не соответствует цене ${listed}`, orderId);
    throw new HttpError(502, "bad_supplier_tx", "Поставщик вернул неожиданную сумму оплаты");
  }
  const [rates, pricing] = await Promise.all([getRates(), getPricing()]);
  const costUsd = nanoToUsd(costNano, rates.tonUsd);
  const rule = pricing[category];
  return { tx, costNano, costUsd, priceUsd: priceFor(costUsd, rule), tonUsd: rates.tonUsd, rule };
}

async function userRate(user: AppUser, what: string, limit: number) {
  const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `rent:${what}:${user.id}`, p_limit: limit, p_window_seconds: 60 });
  if (!ok) throw new HttpError(429, "too_many_requests", "Слишком много запросов, подождите минуту");
}

function ensureAvailable() {
  if (!maConfigured() || !walletConfigured()) throw new HttpError(503, "rent_not_configured", "Аренда ещё не подключена");
}

function parseDays(v: unknown, min: number, max: number): number {
  const d = Number(v);
  if (!Number.isInteger(d) || d < min || d > max) throw new HttpError(400, "bad_days", `Срок аренды: от ${min} до ${max} дн.`);
  return d;
}

export async function quote(req: Request, user: AppUser) {
  ensureAvailable();
  const b = await readJson<{ id?: string; days?: number }>(req);
  const c = await loadItem(String(b.id ?? ""));
  const cfg = await getConfig();
  if (!cfg.categories[c.category].enabled) throw new HttpError(404, "category_disabled", "Категория сейчас недоступна");
  const bounds = dayBounds(c.item, cfg.categories[c.category]);
  const days = parseDays(b.days, bounds.min, bounds.max);
  await userRate(user, "quote", 30);
  try {
    const q = await buildQuote(c.category, c.item.nft_address, "rent", days, c.item.price_per_day);
    return { days, price_usd: q.priceUsd, ends_at: new Date(Date.now() + days * DAY * 1000).toISOString() };
  } catch (e) {
    throw toHttp(e);
  }
}

// ---------------------------------------------------------------- orders

const ORDER_COLS = "id,user_id,kind,rental_id,category,nft_address,nft_name,image_url,attributes,days,price_per_day_nano,cost_nano,ton_usd,cost_usd,price_usd,pricing_rule,status,tx,valid_until,wallet_seqno,msg_hash,end_time_before,end_time,error_code,error_message,attempts,created_at,updated_at,sent_at,completed_at,refunded_at";

interface OrderRow {
  id: string; user_id: string; kind: "rent" | "extend"; rental_id: string | null; category: RentCategory; nft_address: string; nft_name: string;
  image_url: string | null; attributes: unknown; days: number; price_per_day_nano: string; cost_nano: string; ton_usd: string;
  cost_usd: string; price_usd: string; pricing_rule: unknown; status: string; tx: TonTx | null; valid_until: string | null;
  wallet_seqno: number | null; msg_hash: string | null; end_time_before: string | null; end_time: string | null;
  error_code: string | null; error_message: string | null; attempts: number; created_at: string; updated_at: string;
  sent_at: string | null; completed_at: string | null; refunded_at: string | null;
}

async function getOrder(id: string): Promise<OrderRow | null> {
  const { data } = await db().from("rent_orders").select(ORDER_COLS).eq("id", id).maybeSingle();
  return data as OrderRow | null;
}

const STATUS_TEXT: Record<string, string> = {
  reserved: "Оформляется",
  sending: "Оплачивается",
  sent: "Ждём подтверждения",
  completed: "Выполнен",
  refunded: "Отменён, деньги возвращены",
  review: "На проверке",
};

function orderDto(o: OrderRow) {
  return {
    id: o.id, kind: o.kind, category: o.category, name: o.nft_name, image: o.image_url, days: o.days,
    price_usd: Number(o.price_usd), status: o.status, status_text: STATUS_TEXT[o.status] ?? o.status,
    rental_id: o.rental_id, end_time: o.end_time, error: o.status === "refunded" ? o.error_message : null,
    created_at: o.created_at, completed_at: o.completed_at,
  };
}

function rpcToHttp(e: unknown): HttpError {
  const code = dbErrorCode(e);
  const map: Record<string, [number, string]> = {
    insufficient_funds: [402, "Недостаточно средств на балансе"],
    user_blocked: [403, "Аккаунт заблокирован"],
    already_rented: [409, "Эту позицию уже арендовали"],
    in_progress: [409, "Эта позиция сейчас оформляется, попробуйте позже"],
    rental_not_found: [404, "Аренда не найдена"],
    invalid_idempotency_key: [400, "Повторите запрос"],
  };
  if (code && map[code]) return new HttpError(map[code][0], code, map[code][1]);
  return toHttp(e);
}

async function createOrder(user: AppUser, args: {
  key: string; kind: "rent" | "extend"; rentalId: string | null; category: RentCategory; nft: string; name: string;
  image: string | null; attributes: unknown; days: number; pricePerDay: string; expected: number;
}) {
  // A repeat of the same request returns the same order, without a new quote.
  const { data: existing } = await db().from("rent_orders").select(ORDER_COLS).eq("user_id", user.id).eq("idempotency_key", args.key).maybeSingle();
  if (existing) return orderDto(existing as OrderRow);

  let q: Quote;
  try {
    q = await buildQuote(args.category, args.nft, args.kind, args.days, args.pricePerDay);
  } catch (e) {
    throw toHttp(e);
  }
  if (Number.isFinite(args.expected) && q.priceUsd > args.expected + 0.005) {
    throw new HttpError(409, "price_changed", `Цена изменилась: $${q.priceUsd.toFixed(2)}`, { price_usd: q.priceUsd });
  }
  if (user.balance < q.priceUsd) throw new HttpError(402, "insufficient_funds", "Недостаточно средств на балансе");

  let created: { order_id: string; created: boolean };
  try {
    created = await rpc("hm_rent_order_create", {
      p_user_id: user.id, p_idempotency_key: args.key, p_kind: args.kind, p_rental_id: args.rentalId,
      p_category: args.category, p_nft_address: args.nft, p_nft_name: args.name, p_image_url: args.image,
      p_attributes: args.attributes ?? [], p_days: args.days, p_price_per_day_nano: args.pricePerDay,
      p_cost_nano: q.costNano.toString(), p_ton_usd: q.tonUsd, p_cost_usd: Number(q.costUsd.toFixed(4)),
      p_price_usd: q.priceUsd, p_pricing_rule: q.rule, p_tx: q.tx, p_valid_until: new Date(q.tx.validUntil * 1000).toISOString(),
    });
  } catch (e) {
    throw rpcToHttp(e);
  }
  if (created.created) {
    try { await processOrder(created.order_id); } catch (e) { console.error("rent process", e); }
  }
  const o = await getOrder(created.order_id);
  return orderDto(o!);
}

export async function createRentOrder(req: Request, user: AppUser) {
  ensureAvailable();
  const b = await readJson<{ id?: string; days?: number; expected_price?: number; idempotency_key?: string }>(req);
  const key = String(b.idempotency_key ?? "");
  if (key.length < 8 || key.length > 100) throw new HttpError(400, "invalid_idempotency_key", "Повторите запрос");
  await userRate(user, "order", 10);
  const c = await loadItem(String(b.id ?? ""));
  const cfg = await getConfig();
  if (!cfg.categories[c.category].enabled) throw new HttpError(404, "category_disabled", "Категория сейчас недоступна");
  const bounds = dayBounds(c.item, cfg.categories[c.category]);
  const days = parseDays(b.days, bounds.min, bounds.max);
  if (c.item.is_sellable_during_rent) throw new HttpError(409, "item_unavailable", "Позиция недоступна");
  return await createOrder(user, {
    key, kind: "rent", rentalId: null, category: c.category, nft: c.item.nft_address, name: c.item.nft_name,
    image: c.image, attributes: attrs(c.item), days, pricePerDay: c.item.price_per_day, expected: Number(b.expected_price),
  });
}

export async function getUserOrder(id: string, user: AppUser) {
  let o = await getOrder(id);
  if (!o || o.user_id !== user.id) throw new HttpError(404, "not_found", "Заказ не найден");
  if (["reserved", "sending", "sent"].includes(o.status)) {
    // Polled by the client while it waits; at most one check per 5 s per order.
    const ok = await rpc<boolean>("hm_rate_take", { p_bucket: `rent:poll:${id}`, p_limit: 1, p_window_seconds: 5 });
    if (ok) {
      try { await driveOrder(o); } catch (e) { console.error("rent drive", e); }
      o = (await getOrder(id))!;
    }
  }
  return orderDto(o);
}

// --------------------------------------------------- send & confirmation

async function setOrder(id: string, patch: Record<string, unknown>, whereStatus?: string): Promise<boolean> {
  let q = db().from("rent_orders").update(patch).eq("id", id);
  if (whereStatus) q = q.eq("status", whereStatus);
  const { data, error } = await q.select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function log(id: string, status: string | null, note: string) {
  await rpc("hm_rent_log", { p_order_id: id, p_status: status, p_note: note.slice(0, 500) }).catch(() => {});
}

async function refund(o: OrderRow, code: string, message: string, from: string[] = [o.status]) {
  const r = await rpc<{ refunded: boolean }>("hm_rent_order_refund", { p_order_id: o.id, p_code: code, p_message: message, p_from: from });
  if (r.refunded) {
    const { data: u } = await db().from("users").select("telegram_id").eq("id", o.user_id).single();
    if (u?.telegram_id) {
      await notifyUser(Number(u.telegram_id), `HolyMarket: ${o.kind === "extend" ? "продление" : "аренда"} «${o.nft_name}» не оформлена. ${message}. $${Number(o.price_usd).toFixed(2)} вернулись на баланс.`);
    }
  }
}

/** Sends a reserved order's transaction from the rent wallet. */
export async function processOrder(id: string): Promise<void> {
  const o = await getOrder(id);
  if (!o || o.status !== "reserved") return;
  await setOrder(id, { attempts: o.attempts + 1 });

  if (Date.now() - new Date(o.created_at).getTime() > RESERVE_TIMEOUT_MS) {
    await refund(o, "not_sent", "Не удалось оплатить аренду у поставщика");
    return;
  }

  let tx = o.tx;
  try {
    // Marketapp transactions are short-lived; rebuild an expired one, at no
    // more than the price the buyer already paid.
    if (!tx || tx.validUntil * 1000 < Date.now() + 30_000) {
      const q = await buildQuote(o.category, o.nft_address, o.kind, o.days, o.price_per_day_nano.toString(), o.id);
      if (q.priceUsd > Number(o.price_usd)) {
        await refund(o, "price_changed", "Цена у поставщика изменилась");
        return;
      }
      tx = q.tx;
      await setOrder(id, { tx, valid_until: new Date(tx.validUntil * 1000).toISOString(), cost_nano: q.costNano.toString(), cost_usd: Number(q.costUsd.toFixed(4)) }, "reserved");
    }

    const need = txTotalNano(tx) + FEE_NANO * 3n;
    const w = await walletState();
    if (w.balanceNano < need) {
      await logRentError("wallet", "rent wallet", `Не хватает средств на кошельке аренды: есть ${Number(w.balanceNano) / NANO}, нужно ${Number(need) / NANO} GRAM`, id);
      await notifyAdmins(`HolyMarket: на кошельке аренды не хватает GRAM для заказа «${o.nft_name}». Есть ${(Number(w.balanceNano) / NANO).toFixed(3)}, нужно ${(Number(need) / NANO).toFixed(3)}. Пополните кошелёк ${w.address}.`, "rent-wallet-low", 1800);
      await refund(o, "supplier_unavailable", "Аренда временно недоступна");
      return;
    }

    await sendTx(id, tx, async (seqno, hash) => {
      const ok = await setOrder(id, { status: "sending", wallet_seqno: seqno, msg_hash: hash }, "reserved");
      if (!ok) throw new WalletError("order_changed", "Заказ уже обрабатывается");
    });
    await setOrder(id, { status: "sent", sent_at: new Date().toISOString() }, "sending");
    rentedMemo = null;
    await log(id, "sent", "Транзакция отправлена в сеть");
  } catch (e) {
    if (e instanceof WalletError && (e.code === "wallet_busy" || e.code === "order_changed")) return; // retried later
    if (e instanceof WalletError && e.code === "tx_expired") return; // rebuilt on the next pass
    const cur = await getOrder(id);
    if (cur?.status === "sending") {
      // Signed and possibly broadcast: the chain decides (see checkOrder).
      await log(id, "sending", `Ошибка при отправке: ${(e as Error).message}`.slice(0, 300));
      return;
    }
    if (cur?.status !== "reserved") return;
    if (e instanceof MaError && (e.kind === "timeout" || e.kind === "network" || e.kind === "rate_limited")) {
      await log(id, "reserved", cleanError(e));
      return; // temporary; the reserve timeout refunds if it persists
    }
    if (e instanceof WalletError) {
      await logRentError("wallet", "rent wallet", e.message, id);
      await notifyAdmins(`HolyMarket: кошелёк аренды не настроен: ${e.message}`, "rent-wallet-cfg", 1800);
      await refund(cur, e.code, "Аренда временно недоступна");
      return;
    }
    await refund(cur, e instanceof MaError ? `marketapp_${e.status ?? e.kind}` : "error", e instanceof MaError ? cleanError(e) : "Не удалось оформить аренду");
  }
}

let rentedMemo: { at: number; items: RentedItem[] } | null = null;
async function rentedNow(): Promise<RentedItem[]> {
  if (rentedMemo && Date.now() - rentedMemo.at < 4000) return rentedMemo.items;
  const items = await myRented();
  rentedMemo = { at: Date.now(), items };
  return items;
}

function normAddr(a: string): string {
  try { return Address.parse(a).toRawString(); } catch { return a; }
}

async function findRented(nft: string): Promise<RentedItem | undefined> {
  const raw = normAddr(nft);
  return (await rentedNow()).find((i) => normAddr(i.nft_address) === raw);
}

/** Moves a sent order forward: completes it, refunds it or sends it to review. */
export async function checkOrder(o: OrderRow, force = false): Promise<void> {
  if (o.status !== "sending" && o.status !== "sent" && !(force && o.status === "review")) return;
  const r = await findRented(o.nft_address);
  const endMs = r ? r.end_time * 1000 : 0;
  const confirmed = r && endMs > Date.now() &&
    (o.kind === "rent" || (o.end_time_before && endMs > new Date(o.end_time_before).getTime() + 3600_000));
  if (confirmed) {
    try {
      await rpc("hm_rent_order_complete", { p_order_id: o.id, p_end_time: new Date(endMs).toISOString(), p_note: "Аренда подтверждена Marketapp" });
    } catch (e) {
      await logRentError("db", "complete", `${dbErrorCode(e) ?? (e as Error).message}`, o.id);
      return;
    }
    rentedMemo = null;
    const { data: u } = await db().from("users").select("telegram_id").eq("id", o.user_id).single();
    if (u?.telegram_id) {
      await notifyUser(Number(u.telegram_id), `HolyMarket: ${o.kind === "extend" ? "аренда продлена" : "аренда оформлена"} — «${o.nft_name}» до ${new Date(endMs).toLocaleString("ru-RU", { timeZone: "UTC" })} UTC.`);
    }
    return;
  }

  if (o.wallet_seqno == null) return;
  const seqno = await currentSeqno();
  const validUntil = o.valid_until ? new Date(o.valid_until).getTime() : 0;
  if (seqno <= o.wallet_seqno) {
    // Not applied. After validUntil it can never be applied: safe to refund.
    if (Date.now() > validUntil + 60_000) {
      await refund(o, "tx_not_applied", "Транзакция не прошла в сети");
    }
    return;
  }
  if (o.status === "sending") await setOrder(o.id, { status: "sent", sent_at: new Date().toISOString() }, "sending");
  const since = o.sent_at ? new Date(o.sent_at).getTime() : Date.now();
  if (o.status !== "review" && Date.now() - since > CONFIRM_TIMEOUT_MS) {
    await setOrder(o.id, { status: "review", error_code: "not_confirmed", error_message: "Транзакция прошла, но Marketapp не подтвердил аренду" });
    await log(o.id, "review", "Транзакция прошла, но аренда не появилась в Marketapp. Нужна проверка администратора.");
    await notifyAdmins(`HolyMarket: заказ аренды «${o.nft_name}» на проверке: транзакция прошла, но Marketapp не показывает аренду. Админка → Marketapp → Заказы.`, `rent-review-${o.id}`, 86400);
  }
}

async function driveOrder(o: OrderRow) {
  if (o.status === "reserved") await processOrder(o.id);
  else await checkOrder(o);
}

// --------------------------------------------------------------- rentals

const RENTAL_COLS = "id,user_id,category,nft_address,nft_name,image_url,attributes,status,started_at,end_time,total_days,login_code_enabled,ended_at,created_at";

interface RentalRow {
  id: string; user_id: string; category: RentCategory; nft_address: string; nft_name: string; image_url: string | null;
  attributes: unknown; status: string; started_at: string; end_time: string; total_days: number; login_code_enabled: boolean;
  ended_at: string | null; created_at: string;
}

function rentalDto(r: RentalRow, cfg: RentConfig) {
  const leftMs = new Date(r.end_time).getTime() - Date.now();
  return {
    id: r.id, category: r.category, title: LABELS[r.category], name: r.nft_name, image: r.image_url, attributes: r.attributes,
    status: r.status, started_at: r.started_at, end_time: r.end_time, total_days: r.total_days,
    days_left: r.status === "active" ? Math.max(0, Math.ceil(leftMs / (DAY * 1000))) : 0,
    ending_soon: r.status === "active" && leftMs < 3 * DAY * 1000,
    can_extend: r.status === "active" && cfg.categories[r.category].enabled && leftMs > 0,
    after_end: AFTER_END[r.category],
    actions: r.status !== "active" ? [] : r.category === "numbers" ? ["login_code"] : r.category === "usernames" ? ["tonconnect"] : ["telegram", "tonconnect"],
  };
}

export async function listRentals(user: AppUser) {
  const cfg = await getConfig();
  const [{ data: rentals }, { data: orders }] = await Promise.all([
    db().from("rentals").select(RENTAL_COLS).eq("user_id", user.id).order("created_at", { ascending: false }).limit(50),
    db().from("rent_orders").select(ORDER_COLS).eq("user_id", user.id).neq("status", "completed").order("created_at", { ascending: false }).limit(20),
  ]);
  return {
    rentals: ((rentals ?? []) as RentalRow[]).map((r) => rentalDto(r, cfg)),
    orders: ((orders ?? []) as OrderRow[]).map(orderDto),
  };
}

async function ownRental(id: string, user: AppUser): Promise<RentalRow> {
  const { data } = await db().from("rentals").select(RENTAL_COLS).eq("id", id).maybeSingle();
  if (!data || (data as RentalRow).user_id !== user.id) throw new HttpError(404, "not_found", "Аренда не найдена");
  return data as RentalRow;
}

function requireActive(r: RentalRow) {
  if (r.status !== "active" || new Date(r.end_time).getTime() <= Date.now()) throw new HttpError(409, "rental_ended", "Аренда закончилась");
}

export async function rentalDetail(id: string, user: AppUser) {
  const r = await ownRental(id, user);
  const cfg = await getConfig();
  const { data: orders } = await db().from("rent_orders").select(ORDER_COLS).eq("rental_id", id).order("created_at", { ascending: false }).limit(20);
  return { ...rentalDto(r, cfg), orders: ((orders ?? []) as OrderRow[]).map(orderDto) };
}

async function extendInfo(r: RentalRow) {
  const cfg = await getConfig();
  if (!cfg.categories[r.category].enabled) throw new HttpError(404, "category_disabled", "Продление сейчас недоступно");
  let item: RentedItem | undefined;
  try { item = await findRented(r.nft_address); } catch (e) { throw toHttp(e); }
  if (!item) throw new HttpError(409, "not_extendable", "Поставщик не показывает эту аренду, продление недоступно");
  const maxDays = Math.floor((item.extend_duration ?? 0) / DAY);
  const c = cfg.categories[r.category];
  const max = c.max_days ? Math.min(maxDays, c.max_days) : maxDays;
  if (max < 1) throw new HttpError(409, "not_extendable", "Владелец не разрешает продлить эту аренду дольше");
  return { item, max };
}

export async function extendQuote(id: string, req: Request, user: AppUser) {
  ensureAvailable();
  const r = await ownRental(id, user);
  requireActive(r);
  const b = await readJson<{ days?: number }>(req);
  const { item, max } = await extendInfo(r);
  if (b.days === undefined) return { max_days: max };
  const days = parseDays(b.days, 1, max);
  await userRate(user, "quote", 30);
  try {
    const q = await buildQuote(r.category, r.nft_address, "extend", days, item.price_per_day);
    return { days, max_days: max, price_usd: q.priceUsd, ends_at: new Date(new Date(r.end_time).getTime() + days * DAY * 1000).toISOString() };
  } catch (e) {
    throw toHttp(e);
  }
}

export async function extendOrder(id: string, req: Request, user: AppUser) {
  ensureAvailable();
  const r = await ownRental(id, user);
  requireActive(r);
  const b = await readJson<{ days?: number; expected_price?: number; idempotency_key?: string }>(req);
  const key = String(b.idempotency_key ?? "");
  if (key.length < 8 || key.length > 100) throw new HttpError(400, "invalid_idempotency_key", "Повторите запрос");
  await userRate(user, "order", 10);
  const { item, max } = await extendInfo(r);
  const days = parseDays(b.days, 1, max);
  return await createOrder(user, {
    key, kind: "extend", rentalId: r.id, category: r.category, nft: r.nft_address, name: r.nft_name, image: r.image_url,
    attributes: r.attributes, days, pricePerDay: item.price_per_day, expected: Number(b.expected_price),
  });
}

// --------------------------------------------------------------- delivery

function pickCode(o: Record<string, unknown>): string | null {
  for (const k of ["code", "login_code", "loginCode"]) {
    const v = o[k];
    if ((typeof v === "string" && v.trim()) || typeof v === "number") return String(v).trim();
  }
  return null;
}

function flatStrings(o: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o ?? {})) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") out[k.slice(0, 40)] = String(v).slice(0, 300);
  }
  return out;
}

/** Login code for a rented anonymous number (Fragment, via Marketapp). */
export async function loginCode(id: string, user: AppUser) {
  const r = await ownRental(id, user);
  requireActive(r);
  if (r.category !== "numbers") throw new HttpError(400, "not_supported", "Коды входа есть только у анонимных номеров");
  await userRate(user, "code", 6);
  const path = `/v1/rent/${encodeURIComponent(r.nft_address)}`;
  try {
    if (!r.login_code_enabled) {
      // Codes are off by default; turning them on once is enough.
      await ma(`${path}/toggle-login-code/`, { method: "POST", body: { can_receive: 1 } });
      await db().from("rentals").update({ login_code_enabled: true }).eq("id", r.id);
    }
    const res = await ma<Record<string, unknown>>(`${path}/login-code/`, { method: "POST", quietStatuses: [404] });
    const code = pickCode(res);
    return { code, details: code ? {} : flatStrings(res), hint: code ? null : "Кода пока нет. Запросите вход в Telegram на этот номер и нажмите ещё раз через несколько секунд." };
  } catch (e) {
    if (e instanceof MaError && e.status === 404) {
      return { code: null, details: {}, hint: "Кода пока нет. Запросите вход в Telegram на этот номер и нажмите ещё раз через несколько секунд." };
    }
    throw toHttp(e);
  }
}

function validTonConnectUrl(u: string): boolean {
  if (u.length < 20 || u.length > 4000) return false;
  let parsed: URL;
  try { parsed = new URL(u); } catch { return false; }
  if (!["tc:", "https:"].includes(parsed.protocol)) return false;
  const p = parsed.searchParams;
  return !!p.get("id") && !!p.get("r") && (p.get("v") ?? "2") === "2";
}

/** Max the shop's wallet pays for a connection transaction, nanoGRAM. */
const CONNECT_TX_CAP = 300_000_000n;

/** Connects the rented username / gift to the buyer's Fragment session. */
export async function tonConnect(id: string, req: Request, user: AppUser) {
  const r = await ownRental(id, user);
  requireActive(r);
  if (r.category === "numbers") throw new HttpError(400, "not_supported", "Для номеров используйте коды входа");
  const b = await readJson<{ url?: string }>(req);
  const tcUrl = String(b.url ?? "").trim();
  if (!validTonConnectUrl(tcUrl)) throw new HttpError(400, "bad_link", "Это не ссылка TON Connect. Скопируйте ссылку из окна «Connect Wallet» на fragment.com.");
  await userRate(user, "tonconnect", 5);
  let res: Record<string, unknown>;
  try {
    res = await ma<Record<string, unknown>>(`/v1/rent/${encodeURIComponent(r.nft_address)}/tonconnect/`, { method: "POST", body: { tonconnect_url: tcUrl }, timeoutMs: 30_000 });
  } catch (e) {
    throw toHttp(e);
  }
  // The connection may need a transaction from the rent wallet.
  const tx = (res.transaction ?? (res.tx as Record<string, unknown> | undefined)) as unknown;
  if (validTx(tx)) {
    if (txTotalNano(tx) > CONNECT_TX_CAP) {
      await logRentError("wallet", "tonconnect", `Транзакция подключения на ${txTotalNano(tx)} нанограм больше лимита`, undefined);
      throw new HttpError(409, "connect_tx_too_big", "Подключение требует необычно большую оплату, обратитесь в поддержку");
    }
    try {
      await sendTx(`tc:${r.id}`, tx, async () => {});
    } catch (e) {
      if (e instanceof WalletError && e.code === "wallet_busy") throw new HttpError(409, "wallet_busy", "Кошелёк занят, повторите через минуту");
      throw toHttp(e);
    }
    return { status: "sent", message: "Подтверждение отправлено. Через 10–30 секунд обновите страницу на fragment.com." };
  }
  const flat = flatStrings(res);
  return { status: flat.status ?? "ok", message: flat.message ?? flat.detail ?? "Готово. Обновите страницу на fragment.com." };
}

function customerId(user: AppUser) {
  return `hm_${user.telegram_id}`;
}

function tgError(e: unknown): HttpError {
  if (e instanceof MaError && (e.status === 429 || e.status === 503)) {
    const wait = e.retryAfter ? ` через ${Math.ceil(e.retryAfter / 60)} мин.` : " позже";
    return new HttpError(429, "telegram_busy", `Telegram просит подождать. Попробуйте${wait}`, { retry_after: e.retryAfter });
  }
  return toHttp(e);
}

/** Starts the Telegram login of the buyer (for gift display). */
export async function tgConnect(id: string, user: AppUser) {
  const r = await ownRental(id, user);
  requireActive(r);
  if (r.category !== "gifts") throw new HttpError(400, "not_supported", "Показ в Telegram есть только у подарков");
  await userRate(user, "tg", 6);
  try {
    const res = await ma<{ status: string; link?: string | null; telegram?: { name?: string; username?: string } | null }>(
      "/v1/rent/tg/connect/", { method: "POST", body: { customer_id: customerId(user) }, timeoutMs: 20_000 },
    );
    return { status: res.status, link: res.link ?? null, telegram: res.telegram ? { name: res.telegram.name ?? null, username: res.telegram.username ?? null } : null };
  } catch (e) {
    throw tgError(e);
  }
}

export async function tgStatus(id: string, user: AppUser) {
  const r = await ownRental(id, user);
  if (r.category !== "gifts") throw new HttpError(400, "not_supported", "Показ в Telegram есть только у подарков");
  await userRate(user, "tgs", 40);
  try {
    const res = await ma<{ status: string; link?: string | null; telegram?: { name?: string; username?: string } | null }>(
      "/v1/rent/tg/status/", { query: { customer_id: customerId(user) }, quietStatuses: [400] },
    );
    return { status: res.status, link: res.link ?? null, telegram: res.telegram ? { name: res.telegram.name ?? null, username: res.telegram.username ?? null } : null };
  } catch (e) {
    if (e instanceof MaError && e.status === 400) return { status: "stopped", link: null, telegram: null, message: e.message };
    throw tgError(e);
  }
}

export async function tgDisplay(id: string, user: AppUser) {
  const r = await ownRental(id, user);
  requireActive(r);
  if (r.category !== "gifts") throw new HttpError(400, "not_supported", "Показ в Telegram есть только у подарков");
  await userRate(user, "tgd", 3);
  try {
    const res = await ma<{ displayed?: string; message?: string }>(`/v1/rent/tg/${encodeURIComponent(r.nft_address)}/display/`, {
      method: "POST", body: { customer_id: customerId(user) }, timeoutMs: 30_000,
    });
    return { displayed: res.displayed ?? null, message: res.message ?? "Готово" };
  } catch (e) {
    throw tgError(e);
  }
}

// -------------------------------------------------------------- reconcile

/** Cron: drives orders, ends rentals and reminds buyers before the end. */
export async function reconcileRent(limit = 10) {
  const out = { orders: 0, ended: 0, reminded: 0, synced: false as boolean | string };
  if (!maConfigured()) return { ...out, skipped: "not_configured" };

  const { data: orders } = await db().from("rent_orders").select(ORDER_COLS)
    .in("status", ["reserved", "sending", "sent"]).lt("updated_at", new Date(Date.now() - 15_000).toISOString())
    .order("updated_at", { ascending: true }).limit(limit);
  for (const o of (orders ?? []) as OrderRow[]) {
    try { await driveOrder(o); out.orders++; } catch (e) { console.error("rent reconcile order", o.id, e); }
  }

  // Ended rentals.
  const { data: ended } = await db().from("rentals").update({ status: "ended", ended_at: new Date().toISOString() })
    .eq("status", "active").lt("end_time", new Date().toISOString()).select("id,user_id,nft_name,category");
  out.ended = (ended ?? []).length;
  for (const r of ended ?? []) {
    const { data: u } = await db().from("users").select("telegram_id").eq("id", r.user_id).single();
    if (u?.telegram_id) await notifyUser(Number(u.telegram_id), `HolyMarket: аренда «${r.nft_name}» закончилась. ${AFTER_END[r.category as RentCategory]}`);
  }

  // Reminders 3 days and 1 day before the end.
  for (const [flag, days] of [["notified_3d", 3], ["notified_1d", 1]] as const) {
    const { data: due } = await db().from("rentals").select("id,user_id,nft_name,category,end_time")
      .eq("status", "active").eq(flag, false).lt("end_time", new Date(Date.now() + days * DAY * 1000).toISOString()).limit(50);
    for (const r of due ?? []) {
      const { data: claimed } = await db().from("rentals").update({ [flag]: true }).eq("id", r.id).eq(flag, false).select("id");
      if (!claimed?.length) continue;
      const { data: u } = await db().from("users").select("telegram_id").eq("id", r.user_id).single();
      if (!u?.telegram_id) continue;
      const end = new Date(r.end_time);
      await notifyUser(Number(u.telegram_id),
        `HolyMarket: аренда «${r.nft_name}» закончится ${end.toLocaleString("ru-RU", { timeZone: "UTC" })} UTC. ${AFTER_END[r.category as RentCategory]} Продлить можно в разделе «Покупки» → «Аренда».`);
      out.reminded++;
    }
  }

  // Every 10 minutes: rentals that Marketapp no longer shows ended early.
  const tick = await rpc<boolean>("hm_rate_take", { p_bucket: "rent:sync", p_limit: 1, p_window_seconds: 600 });
  if (tick) {
    try {
      const { data: active } = await db().from("rentals").select("id,nft_address,end_time").eq("status", "active").limit(500);
      if (active?.length) {
        const items = await myRented();
        const shown = new Map(items.map((i) => [normAddr(i.nft_address), i]));
        for (const r of active) {
          const i = shown.get(normAddr(r.nft_address));
          if (!i && new Date(r.end_time).getTime() > Date.now() + 3600_000) {
            await db().from("rentals").update({ status: "ended_early", ended_at: new Date().toISOString() }).eq("id", r.id).eq("status", "active");
            await logRentError("sync", "my-rented", `Аренда ${r.id} пропала из Marketapp до срока`);
          } else if (i && i.end_time * 1000 > new Date(r.end_time).getTime() + 60_000) {
            await db().from("rentals").update({ end_time: new Date(i.end_time * 1000).toISOString() }).eq("id", r.id);
          }
        }
      }
      out.synced = true;
    } catch (e) {
      out.synced = (e as Error).message;
    }
  }
  return out;
}

// ------------------------------------------------------------------ admin

export async function adminOverview() {
  const cfg = await getConfig();
  const pricing = await getPricing();
  const connection: { ok: boolean; message: string; rented?: number } = { ok: false, message: "MARKETAPP_API_TOKEN не задан" };
  if (maConfigured()) {
    try {
      const items = await myRented(200);
      connection.ok = true;
      connection.message = "Подключено";
      connection.rented = items.length;
    } catch (e) {
      connection.message = e instanceof MaError ? `${e.message}${e.code ? ` (${e.code})` : ""}` : String(e);
    }
  }
  let wallet: Record<string, unknown> = { configured: walletConfigured() };
  if (walletConfigured()) {
    try {
      const [w, rates] = await Promise.all([walletState(), getRates().catch(() => null)]);
      const gram = Number(w.balanceNano) / NANO;
      wallet = { configured: true, address: w.address, version: w.version, status: w.status, balance_gram: gram, balance_usd: rates ? Number((gram * rates.tonUsd).toFixed(2)) : null };
    } catch (e) {
      wallet = { configured: true, error: (e as Error).message };
    }
  }
  const counts: Record<string, number> = {};
  for (const s of ["reserved", "sending", "sent", "review"]) {
    const { count } = await db().from("rent_orders").select("id", { count: "exact", head: true }).eq("status", s);
    counts[s] = count ?? 0;
  }
  const { count: active } = await db().from("rentals").select("id", { count: "exact", head: true }).eq("status", "active");
  const { count: errors24 } = await db().from("rent_api_errors").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - DAY * 1000).toISOString());
  return { config: cfg, pricing, connection, wallet, orders: counts, active_rentals: active ?? 0, errors_24h: errors24 ?? 0 };
}

export async function adminPutSettings(req: Request, user: AppUser) {
  const b = await readJson<{ config?: unknown; pricing?: Record<string, unknown> }>(req);
  const now = new Date().toISOString();
  if (b.config !== undefined) {
    const cfg = normConfig(b.config);
    for (const c of CATEGORIES) {
      const x = cfg.categories[c];
      if (x.min_days && x.max_days && x.min_days > x.max_days) throw new HttpError(400, "bad_days", `${LABELS[c]}: минимум больше максимума`);
      if ((x.min_days ?? 0) > 3650 || (x.max_days ?? 0) > 3650) throw new HttpError(400, "bad_days", "Слишком большой срок");
    }
    await db().from("app_settings").upsert({ key: "rent.config", value: cfg, updated_at: now, updated_by: user.telegram_id });
    await db().from("lzt_cache").delete().like("key", "rent:list:%");
  }
  if (b.pricing !== undefined) {
    const next = {} as Record<RentCategory, PricingRule>;
    const cur = await getPricing();
    for (const c of CATEGORIES) {
      next[c] = b.pricing[c] !== undefined ? normalizeRule(b.pricing[c]) : cur[c];
      const err = validateRule(next[c]);
      if (err) throw new HttpError(400, "bad_pricing", `${LABELS[c]}: ${err}`);
    }
    await db().from("app_settings").upsert({ key: "rent.pricing", value: next, updated_at: now, updated_by: user.telegram_id });
  }
  return { config: await getConfig(), pricing: await getPricing() };
}

export async function adminOrders(url: URL) {
  const status = url.searchParams.get("status");
  const limit = intParam(url.searchParams.get("limit"), { min: 1, max: 100 }) ?? 30;
  const offset = intParam(url.searchParams.get("offset"), { min: 0, max: 100000 }) ?? 0;
  let q = db().from("rent_orders").select(`${ORDER_COLS},users(telegram_id,username,first_name)`, { count: "exact" })
    .order("created_at", { ascending: false }).range(offset, offset + limit - 1);
  if (status) q = q.eq("status", status);
  const { data, count, error } = await q;
  if (error) throw error;
  return {
    total: count ?? 0,
    items: (data ?? []).map((o) => {
      const r = o as unknown as OrderRow & { users: unknown };
      return {
        ...orderDto(r), user: r.users, cost_usd: Number(r.cost_usd), cost_gram: Number(r.cost_nano) / NANO,
        profit_usd: Number((Number(r.price_usd) - Number(r.cost_usd)).toFixed(2)), error_code: r.error_code,
        error_message: r.error_message, attempts: r.attempts, wallet_seqno: r.wallet_seqno, nft_address: r.nft_address,
      };
    }),
  };
}

export async function adminOrderDetail(id: string) {
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  const { data: events } = await db().from("rent_order_events").select("status,note,created_at").eq("order_id", id).order("id");
  const { tx: _tx, ...rest } = o;
  return { ...rest, events: events ?? [] };
}

export async function adminOrderAction(id: string, action: string) {
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  if (action === "check") {
    rentedMemo = null;
    try { if (o.status === "reserved") await processOrder(id); else await checkOrder(o, true); } catch (e) { throw toHttp(e); }
  } else if (action === "refund") {
    if (o.status !== "review" && o.status !== "reserved") {
      throw new HttpError(409, "not_refundable", "Вернуть деньги вручную можно только для заказа на проверке");
    }
    await refund(o, "admin_refund", "Возврат по решению администратора");
  } else {
    throw new HttpError(400, "bad_action", "Неизвестное действие");
  }
  return await adminOrderDetail(id);
}

export async function adminRentals(url: URL) {
  const status = url.searchParams.get("status") ?? "active";
  const { data, error } = await db().from("rentals").select(`${RENTAL_COLS},users(telegram_id,username,first_name)`)
    .eq("status", status).order("end_time", { ascending: true }).limit(100);
  if (error) throw error;
  return { items: data ?? [] };
}

export async function adminErrors(url: URL) {
  const limit = intParam(url.searchParams.get("limit"), { min: 1, max: 100 }) ?? 50;
  const { data, error } = await db().from("rent_api_errors").select("id,method,endpoint,http_status,error_kind,error_code,message,order_id,created_at")
    .order("id", { ascending: false }).limit(limit);
  if (error) throw error;
  return { items: data ?? [] };
}
