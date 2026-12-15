// User-facing routes of the «Аккаунты» section.

import { CATEGORIES, CATEGORY_BY_SLUG, publicCategory, SORTS } from "./categories.ts";
import { db } from "./db.ts";
import { decryptJson, encryptJson } from "./crypto.ts";
import { HttpError, intParam, readJson } from "./http.ts";
import { asHttp, cached, LztError, lzt } from "./lzt.ts";
import { ALLOWED_ORIGINS, type Credentials, extractCredentials, type LztItem, SOURCE_RE, toDetail, toListItem } from "./mapper.ts";
import { maxCostForPrice, minCostForPrice } from "./pricing.ts";
import { advanceOrder, isHidden, priceCtx, purchase } from "./purchase.ts";
import { usdToRub } from "./fx.ts";
import type { AppUser } from "./auth.ts";

export function meta() {
  return {
    categories: CATEGORIES.map(publicCategory),
    sorts: [
      { id: "newest", label: "Сначала новые" },
      { id: "cheap", label: "Сначала дешёвые" },
      { id: "expensive", label: "Сначала дорогие" },
      { id: "oldest", label: "Сначала старые" },
    ],
  };
}

export async function games(url: URL) {
  const cat = CATEGORY_BY_SLUG.get(url.searchParams.get("category") ?? "");
  if (!cat || !cat.hasGames) throw new HttpError(400, "bad_category", "Для категории нет списка игр");
  try {
    const { data } = await cached(`games:${cat.slug}`, 6 * 3600, 7 * 86400, async () => {
      const r = await lzt<{ games?: Record<string, unknown>[] }>(`/${cat.slug}/games`, { bucket: "search" });
      return (r.games ?? []).map((g) => ({
        id: String(g.app_id),
        title: String(g.ru || g.title || g.abbr || g.app_id),
        img: typeof g.img === "string" && /^https:\/\//.test(g.img) ? g.img : null,
      }));
    });
    return { games: data };
  } catch (e) {
    asHttp(e);
  }
}

export async function search(url: URL) {
  const sp = url.searchParams;
  const cat = CATEGORY_BY_SLUG.get(sp.get("category") ?? "");
  if (!cat) throw new HttpError(400, "bad_category", "Неизвестная категория");
  const ctx = await priceCtx();
  const rule = ctx.rule;

  const q = new URLSearchParams();
  const page = intParam(sp.get("page"), { min: 1, max: 500 }) ?? 1;
  q.set("page", String(page));
  q.set("order_by", SORTS[sp.get("sort") ?? "newest"] ?? SORTS.newest);
  q.set("currency", "rub");
  for (const o of ALLOWED_ORIGINS) q.append("origin[]", o);

  const title = (sp.get("q") ?? "").trim().slice(0, 100);
  if (title) q.set("title", title);

  // User price filter is in our USD prices; translate it to the LZT cost in
  // RUB (the search runs with currency=rub). Bounds are widened by a rouble so
  // rounding never drops a lot; the exact USD bound is re-checked below.
  const usdParam = (v: string | null) => {
    if (v == null || v === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new HttpError(400, "bad_param", "Некорректная цена");
    return Math.round(n * 100) / 100;
  };
  const pmin = usdParam(sp.get("pmin"));
  const pmax = usdParam(sp.get("pmax"));
  if (pmin) q.set("pmin", String(Math.max(1, Math.floor(usdToRub(minCostForPrice(pmin, rule), ctx.rates)) - 1)));
  if (pmax) {
    const c = maxCostForPrice(pmax, rule);
    if (c <= 0) return { items: [], page, hasNextPage: false, total: 0, stale: false };
    q.set("pmax", String(Math.ceil(usdToRub(c, ctx.rates)) + 1));
  }

  for (const id of (sp.get("games") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 10)) {
    if (!/^\d{1,12}$/.test(id)) throw new HttpError(400, "bad_param", "Некорректная игра");
    q.append("game[]", id);
  }

  // Category filters: only whitelisted parameter names reach LZT.
  for (const f of cat.filters) {
    if (f.type === "range") {
      const a = intParam(sp.get(`${f.id}_min`), { min: 0, max: 1_000_000_000 });
      const b = intParam(sp.get(`${f.id}_max`), { min: 0, max: 1_000_000_000 });
      // Money ranges are typed in USD; LZT filters them in RUB.
      const conv = (v: number, up: boolean) => (f.rub ? (up ? Math.ceil : Math.floor)(usdToRub(v, ctx.rates)) : v);
      if (a !== undefined) q.set(f.min, String(conv(a, false)));
      if (b !== undefined) q.set(f.max, String(conv(b, true)));
    } else if (f.type === "toggle" && sp.get(f.id) === "1") {
      q.set(f.param, f.value);
    }
  }

  q.sort();
  const key = `search:${cat.slug}:${q.toString()}`;
  let res;
  try {
    res = await cached(key, 120, 6 * 3600, () => lzt<Record<string, unknown>>(`/${cat.slug}`, { query: q, bucket: "search" }), false, 15 * 60);
  } catch (e) {
    asHttp(e);
  }
  const data = res!.data as { items?: LztItem[]; hasNextPage?: boolean; totalItems?: number; perPage?: number };
  const raw = Array.isArray(data.items) ? data.items : [];

  const ids = raw.map((i) => Number(i.item_id)).filter(Boolean);
  const hidden = new Set<number>();
  if (ids.length) {
    const { data: h } = await db().from("account_hidden_items").select("lzt_item_id").in("lzt_item_id", ids);
    for (const r of h ?? []) hidden.add(Number(r.lzt_item_id));
  }

  const items = raw
    .filter((i) => !hidden.has(Number(i.item_id)) && String(i.item_state ?? "active") === "active")
    .map((i) => toListItem(i, ctx, cat.slug))
    .filter((i): i is NonNullable<typeof i> => !!i)
    .filter((i) => (!pmin || i.price >= pmin) && (!pmax || i.price <= pmax));

  const perPage = Number(data.perPage) || 40;
  const total = Number(data.totalItems) || 0;
  // A plain first page (no filters) also refreshes the category counter.
  const plain = page === 1 && [...sp.keys()].every((k) => k === "category" || k === "sort" || k === "page");
  if (plain && total > 0 && !res!.stale) {
    await db().from("lzt_cache").upsert({ key: `count:${cat.slug}`, payload: { total, at: new Date().toISOString() }, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString() });
  }
  return {
    items,
    page,
    hasNextPage: typeof data.hasNextPage === "boolean" ? data.hasNextPage : page * perPage < total,
    total,
    stale: res!.stale,
  };
}

export async function item(id: number) {
  if (await isHidden(id)) throw new HttpError(404, "not_found", "Предложение недоступно");
  const ctx = await priceCtx();
  let res;
  try {
    // Short cache so that the card shows near-live price/availability while
    // protecting the 120 req/min limit. Purchase always re-reads the lot.
    res = await cached(`item:${id}`, 20, 3600, () => lzt<Record<string, unknown>>(`/${id}`));
  } catch (e) {
    asHttp(e);
  }
  const detail = toDetail(res!.data as never, ctx);
  if (!detail) throw new HttpError(404, "not_found", "Предложение недоступно");
  return { item: detail, stale: res!.stale };
}

const IMAGE_TYPES = new Set(["skins", "pickaxes", "dances", "gliders", "weapons", "agents", "buddies"]);

export async function itemImage(id: number, type: string) {
  if (!IMAGE_TYPES.has(type)) throw new HttpError(400, "bad_param", "Неизвестный тип изображения");
  if (await isHidden(id)) throw new HttpError(404, "not_found", "Предложение недоступно");
  try {
    const { data } = await cached(`image:${id}:${type}`, 3600, 86400, async () => {
      const r = await lzt<{ base64?: string }>(`/${id}/image`, { query: { type } });
      const b = typeof r.base64 === "string" ? r.base64 : "";
      return { src: b ? (b.startsWith("data:") ? b : `data:image/png;base64,${b}`) : null };
    });
    return data;
  } catch (e) {
    if (e instanceof LztError && e.kind === "http" && (e.status === 403 || e.status === 404)) return { src: null };
    asHttp(e);
  }
}

// ------------------------------------------------------------ purchase

export async function buy(req: Request, user: AppUser) {
  const body = await readJson<{ itemId?: unknown; expectedPrice?: unknown; idempotencyKey?: unknown }>(req);
  const itemId = Number(body.itemId);
  const expectedPrice = Number(body.expectedPrice);
  const key = String(body.idempotencyKey ?? "");
  if (!Number.isSafeInteger(itemId) || itemId <= 0) throw new HttpError(400, "bad_request", "Некорректный лот");
  if (!Number.isFinite(expectedPrice) || expectedPrice <= 0) throw new HttpError(400, "bad_request", "Некорректная цена");
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, "bad_request", "Некорректный ключ запроса");
  if (user.is_blocked) throw new HttpError(403, "blocked", "Покупки для вашего аккаунта ограничены");

  const r = await purchase({ userId: user.id, itemId, expectedPrice, idempotencyKey: key });
  return { order: await orderDto(r.orderId, user.id, true) };
}

// ------------------------------------------------------------- orders

/** Refund reason for the buyer; internal supplier details stay in the admin view. */
function buyerError(msg: string | null): string | null {
  if (!msg) return null;
  return SOURCE_RE.test(msg) ? "Покупка не состоялась, средства возвращены" : msg;
}

const STATUS_LABELS: Record<string, string> = {
  reserved: "Оформляется",
  processing: "Покупаем",
  pending_verification: "Проверяем покупку",
  completed: "Получен",
  refunded: "Возврат средств",
};

export async function orders(url: URL, user: AppUser) {
  const page = intParam(url.searchParams.get("page"), { min: 1, max: 1000 }) ?? 1;
  const size = 20;
  const { data, error, count } = await db().from("account_orders")
    .select("id,lzt_item_id,title,category,item_snapshot,price_amount,status,error_message,created_at,completed_at,refunded_at", { count: "exact" })
    .eq("user_id", user.id).order("created_at", { ascending: false })
    .range((page - 1) * size, page * size - 1);
  if (error) throw error;
  return {
    orders: (data ?? []).map((o) => ({
      id: o.id,
      itemId: o.lzt_item_id,
      title: o.title,
      category: o.category,
      mark: (o.item_snapshot as { mark?: string })?.mark ?? "AC",
      categoryTitle: (o.item_snapshot as { categoryTitle?: string })?.categoryTitle ?? null,
      price: Number(o.price_amount),
      status: o.status,
      statusLabel: STATUS_LABELS[o.status] ?? o.status,
      error: o.status === "refunded" ? buyerError(o.error_message) : null,
      createdAt: o.created_at,
      completedAt: o.completed_at,
      refundedAt: o.refunded_at,
    })),
    page,
    hasNextPage: (count ?? 0) > page * size,
  };
}

export async function orderDto(orderId: string, userId: string, drive = false) {
  if (drive) {
    // Status polling also drives unfinished orders (verification / refund).
    const { data: s } = await db().from("account_orders").select("status,user_id").eq("id", orderId).maybeSingle();
    if (s && s.user_id === userId && ["reserved", "processing", "pending_verification"].includes(s.status)) {
      await advanceOrder(orderId);
    }
  }
  const { data: o, error } = await db().from("account_orders").select("*").eq("id", orderId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");

  let credentials: Credentials | null = null;
  if (o.status === "completed" && o.credentials_enc) {
    try {
      credentials = await decryptJson<Credentials>(o.credentials_enc);
    } catch (e) {
      console.error("decrypt failed", o.id, e);
    }
  }
  const snap = (o.item_snapshot ?? {}) as Record<string, unknown>;
  return {
    id: o.id,
    itemId: o.lzt_item_id,
    title: o.title,
    category: o.category,
    categoryTitle: snap.categoryTitle ?? null,
    mark: snap.mark ?? "AC",
    image: snap.image ?? null,
    characteristics: snap.characteristics ?? [],
    includes: snap.includes ?? [],
    guarantee: snap.guarantee ?? null,
    price: Number(o.price_amount),
    status: o.status,
    statusLabel: STATUS_LABELS[o.status] ?? o.status,
    error: o.status === "refunded" ? buyerError(o.error_message) : null,
    createdAt: o.created_at,
    completedAt: o.completed_at,
    refundedAt: o.refunded_at,
    credentials,
    credentialsMissing: o.status === "completed" && !credentials,
    actions: {
      emailCode: o.status === "completed" && !!credentials?.email,
      steamGuard: o.status === "completed" && o.category === "steam",
      telegramCode: o.status === "completed" && o.category === "telegram",
    },
  };
}

/** Re-reads login data from LZT (e.g. after it was missing or changed). */
export async function refreshCredentials(orderId: string, user: AppUser) {
  const { data: o } = await db().from("account_orders").select("id,status,lzt_item_id")
    .eq("id", orderId).eq("user_id", user.id).maybeSingle();
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  if (o.status !== "completed") throw new HttpError(409, "not_completed", "Заказ ещё не завершён");
  let r: { item?: LztItem };
  try {
    r = await lzt(`/${o.lzt_item_id}`, { waitForSlotMs: 5000, orderId: o.id });
  } catch (e) {
    asHttp(e);
  }
  const creds = extractCredentials(r!.item ?? {});
  if (!creds) throw new HttpError(502, "no_credentials", "Данные для входа пока не получены, повторите позже");
  await db().rpc("hm_account_update_credentials", { p_order_id: o.id, p_credentials_enc: await encryptJson(creds) });
  return { order: await orderDto(o.id, user.id) };
}

/** Confirmation codes provided by LZT to the buyer of a lot. */
export async function confirmationCode(req: Request, orderId: string, user: AppUser) {
  const { type } = await readJson<{ type?: string }>(req);
  const { data: o } = await db().from("account_orders").select("id,status,lzt_item_id,category")
    .eq("id", orderId).eq("user_id", user.id).maybeSingle();
  if (!o) throw new HttpError(404, "not_found", "Заказ не найден");
  if (o.status !== "completed") throw new HttpError(409, "not_completed", "Заказ ещё не завершён");

  let path: string;
  if (type === "email") path = `/${o.lzt_item_id}/email-code`;
  else if (type === "steam_guard" && o.category === "steam") path = `/${o.lzt_item_id}/guard-code`;
  else if (type === "telegram" && o.category === "telegram") path = `/${o.lzt_item_id}/telegram-login-code`;
  else throw new HttpError(400, "bad_param", "Этот тип кода недоступен для заказа");

  const deadline = Date.now() + 25_000;
  while (true) {
    try {
      // email-code / guard-code return `codeData`; telegram-login-code returns `codes`.
      const r = await lzt<{ codeData?: { code?: string; date?: number; textPlain?: string }; codes?: { code?: string; date?: number } }>(path, { waitForSlotMs: 5000, orderId: o.id });
      const c: { code?: string; date?: number; textPlain?: string } = r.codeData ?? r.codes ?? {};
      if (!c.code && !c.textPlain) throw new HttpError(404, "no_code", "Код пока не пришёл, попробуйте через минуту");
      return { code: c.code ?? null, text: c.textPlain ? String(c.textPlain).slice(0, 2000) : null, date: c.date ?? null };
    } catch (e) {
      if (e instanceof LztError && e.has("retry_request") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      if (e instanceof LztError && e.kind === "http" && e.status && e.status < 500) {
        throw new HttpError(409, "code_unavailable", e.errors[0] && !SOURCE_RE.test(e.errors[0]) ? e.errors[0] : "Код недоступен");
      }
      if (e instanceof HttpError) throw e;
      asHttp(e);
    }
  }
}

export async function balanceHistory(user: AppUser) {
  const { data, error } = await db().from("balance_transactions")
    .select("id,amount,balance_after,currency,kind,comment,created_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return { transactions: data };
}

/** Lot counts per category, from what searches already learned. One DB read, no LZT. */
export async function counts() {
  const { data, error } = await db().from("lzt_cache").select("key, payload").like("key", "count:%");
  if (error) throw error;
  const out: Record<string, number> = {};
  for (const r of (data ?? []) as { key: string; payload: { total?: number } }[]) {
    const n = Number(r.payload?.total);
    if (n > 0) out[r.key.slice(6)] = n;
  }
  return { counts: out };
}

/**
 * Background warm-up (cron): refreshes the plain first page of the categories
 * whose counter is oldest, within the search rate limit, so buyers mostly hit
 * the cache. Stops at the first rate-limit refusal.
 */
export async function warmCategories(max = 4): Promise<{ warmed: string[] }> {
  const { data } = await db().from("lzt_cache").select("key, payload").like("key", "count:%");
  const at = new Map<string, number>();
  for (const r of (data ?? []) as { key: string; payload: { at?: string } }[]) at.set(r.key.slice(6), Date.parse(r.payload?.at ?? "") || 0);
  const due = CATEGORIES.map((c) => c.slug)
    .filter((s) => Date.now() - (at.get(s) ?? 0) > 20 * 60_000)
    .sort((a, b) => (at.get(a) ?? 0) - (at.get(b) ?? 0))
    .slice(0, max);
  const warmed: string[] = [];
  for (const slug of due) {
    try {
      await search(new URL(`https://local/accounts/search?category=${encodeURIComponent(slug)}&sort=newest&page=1`));
      warmed.push(slug);
    } catch {
      break;
    }
  }
  return { warmed };
}
