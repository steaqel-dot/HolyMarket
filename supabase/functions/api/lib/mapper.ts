// Maps raw LZT items to the DTOs used by the Mini App.

import { CATEGORIES, CATEGORY_BY_ID, CATEGORY_BY_SLUG, type CategorySpec, type FieldSpec } from "./categories.ts";
import { type PricingRule, priceFor } from "./pricing.ts";
import type { Rates } from "./fx.ts";

/** Everything needed to price a lot: the markup rule and the RUB/USD rate. */
export interface PriceCtx {
  rule: PricingRule;
  rates: Rates;
}

// deno-lint-ignore no-explicit-any
export type LztItem = Record<string, any>;

// Only lots whose origin is the seller's own / lawful registration or resale
// are offered. Lots obtained by brute force, phishing, stealers or recovered
// access are never listed or sold, whatever the admin settings.
export const ALLOWED_ORIGINS = ["personal", "resale", "autoreg", "self_registration"] as const;
export const ORIGIN_LABELS: Record<string, string> = {
  personal: "Личный аккаунт продавца",
  resale: "Перепродажа",
  autoreg: "Авторегистрация",
  self_registration: "Регистрация продавцом",
};

// Buyers must not see where lots come from: lines and links naming the
// source marketplace are dropped from everything shown to them.
export const SOURCE_RE = /lzt|lolz|zelenka|лолз|зеленк|маркет/i;
export function scrubSource(text: string): string {
  return text.split("\n").filter((l) => !SOURCE_RE.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function originAllowed(item: LztItem): boolean {
  return (ALLOWED_ORIGINS as readonly string[]).includes(String(item.item_origin ?? ""));
}

const EMAIL_TYPES: Record<string, string> = {
  native: "Родная почта с доступом",
  autoreg: "Почта (авторег) с доступом",
};

const nf = new Intl.NumberFormat("ru-RU");

function fmtDate(ts: unknown): string | null {
  const n = Number(ts);
  if (!n || n < 0) return null;
  const d = new Date(n * 1000);
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Moscow" });
}

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatField(f: FieldSpec, v: unknown, rates?: Rates): string | null {
  if (v === null || v === undefined || v === "") return null;
  switch (f.kind) {
    case "number": {
      const n = Number(v);
      return Number.isFinite(n) ? nf.format(n) : String(v);
    }
    case "rubles":
    case "money": {
      const n = Number(v);
      if (!Number.isFinite(n)) return String(v);
      // LZT reports these values in RUB; the shop shows money in USD only.
      return rates ? usdFmt.format(n / rates.rubPerUsd) : null;
    }
    case "percent": {
      const n = Number(v);
      return Number.isFinite(n) ? `${Math.round(n * 10) / 10}%` : String(v);
    }
    case "date":
      return fmtDate(v);
    case "bool":
      if (v === true || v === 1 || v === "1" || v === "yes") return "Да";
      if (v === false || v === 0 || v === "0" || v === "no") return "Нет";
      return null;
    default: {
      const s = typeof v === "object" ? null : String(v).trim();
      return s ? s.slice(0, 120) : null;
    }
  }
}

/**
 * LZT cost in RUB (what fast-buy charges our RUB LZT account), or null when
 * the lot has no RUB price.
 */
export function costRub(item: LztItem): number | null {
  const rub = Number(item.rub_price);
  if (Number.isFinite(rub) && rub > 0) return rub;
  if (String(item.price_currency ?? "").toLowerCase() === "rub") {
    const p = Number(item.price);
    if (Number.isFinite(p) && p > 0) return p;
  }
  return null;
}

export function categoryOf(item: LztItem, fallbackSlug?: string): CategorySpec | undefined {
  return CATEGORY_BY_ID.get(Number(item.category_id))
    ?? (fallbackSlug ? CATEGORY_BY_SLUG.get(fallbackSlug) : undefined)
    ?? CATEGORIES.find((c) => c.prefix && Object.keys(item).some((k) => k.startsWith(c.prefix!)));
}

function titleOf(item: LztItem): string {
  return String(item.title || item.title_en || `Аккаунт #${item.item_id}`).trim();
}

function guaranteeOf(item: LztItem): string | null {
  const g = item.guarantee;
  if (g && typeof g === "object" && g.durationPhrase) return String(g.durationPhrase);
  return null;
}

function images(item: LztItem): string[] {
  const links = Array.isArray(item.imagePreviewLinks) ? item.imagePreviewLinks : [];
  return links.filter((u: unknown) => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 8);
}

export interface ListItemDTO {
  id: number;
  title: string;
  category: string | null;
  categoryTitle: string | null;
  mark: string;
  price: number;
  publishedAt: number | null;
  views: number | null;
  guarantee: string | null;
  email: string | null;
  summary: { label: string; value: string }[];
  image: string | null;
}

/** LZT cost converted to USD (unrounded), or null without a RUB price. */
export function costUsd(item: LztItem, rates: Rates): number | null {
  const rub = costRub(item);
  return rub == null ? null : rub / rates.rubPerUsd;
}

export function toListItem(item: LztItem, ctx: PriceCtx, fallbackSlug?: string): ListItemDTO | null {
  const cost = costUsd(item, ctx.rates);
  if (cost == null || !originAllowed(item)) return null;
  const cat = categoryOf(item, fallbackSlug);
  const summary: { label: string; value: string }[] = [];
  for (const key of cat?.summary ?? []) {
    const f = cat!.fields.find((x) => x.key === key);
    if (!f) continue;
    const v = formatField(f, item[key], ctx.rates);
    if (v) summary.push({ label: f.label, value: v });
  }
  return {
    id: Number(item.item_id),
    title: titleOf(item),
    category: cat?.slug ?? null,
    categoryTitle: cat?.title ?? null,
    mark: cat?.mark ?? "AC",
    price: priceFor(cost, ctx.rule),
    publishedAt: Number(item.published_date) || null,
    views: Number.isFinite(Number(item.view_count)) ? Number(item.view_count) : null,
    guarantee: guaranteeOf(item),
    email: EMAIL_TYPES[String(item.email_type)] ?? null,
    summary,
    image: images(item)[0] ?? null,
  };
}

export interface ItemDetailDTO extends ListItemDTO {
  description: string | null;
  characteristics: { label: string; value: string }[];
  includes: string[];
  images: string[];
  imageTypes: string[];
  origin: string | null;
  seller: { name: string; soldCount: number | null } | null;
  available: boolean;
  unavailableReason: string | null;
}

export function toDetail(
  raw: { item?: LztItem; canBuyItem?: boolean; cannotBuyItemError?: unknown },
  ctx: PriceCtx,
): ItemDetailDTO | null {
  const item = raw.item ?? (raw as LztItem);
  const base = toListItem(item, ctx);
  if (!base) return null;
  const cat = categoryOf(item);

  const characteristics: { label: string; value: string }[] = [];
  for (const f of cat?.fields ?? []) {
    const v = formatField(f, item[f.key], ctx.rates);
    if (v) characteristics.push({ label: f.label, value: v });
  }
  const origin = ORIGIN_LABELS[String(item.item_origin)] ?? null;
  if (origin) characteristics.push({ label: "Происхождение", value: origin });
  const published = fmtDate(item.published_date);
  if (published) characteristics.push({ label: "Выставлен", value: published });

  const includes: string[] = [Number(item.category_id) === 24 ? "Номер телефона для входа в аккаунт" : "Логин и пароль от аккаунта"];
  if (EMAIL_TYPES[String(item.email_type)]) includes.push(EMAIL_TYPES[String(item.email_type)]);
  if (item.steam_mfa === 1 || item.steam_mfa === true) includes.push("Steam Guard .maFile");
  const g = guaranteeOf(item);
  if (g) includes.push(`Гарантия: ${g}`);
  if (Number(item.category_id) === 24) includes.push("Код входа Telegram — запрашивается в «Мои покупки»");

  const description = String(item.descriptionPlain ?? item.description ?? "").trim() || null;

  let unavailableReason: string | null = null;
  const state = String(item.item_state ?? "");
  if (state && state !== "active") unavailableReason = "Лот уже продан или снят с продажи";
  else if (raw.canBuyItem === false) {
    // LZT explains why *our* LZT account cannot buy (e.g. not enough money on
    // the marketplace's LZT balance). That is internal: never show it to the
    // buyer as is, and never pass LZT's HTML through.
    const why = typeof raw.cannotBuyItemError === "string"
      ? raw.cannotBuyItemError.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()
      : "";
    unavailableReason = !why || /средств|balance|money|funds/i.test(why) || SOURCE_RE.test(why)
      ? "Покупка временно недоступна, попробуйте позже"
      : why.slice(0, 200);
  }

  // The source seller is never shown to buyers.
  const seller = null;

  return {
    ...base,
    description: description ? (scrubSource(description).slice(0, 6000) || null) : null,
    characteristics,
    includes,
    images: images(item),
    imageTypes: cat?.imageTypes ?? [],
    origin,
    seller,
    available: unavailableReason === null,
    unavailableReason,
  };
}

/** Public, non-secret fields kept with the order for history. */
export function snapshotOf(d: ItemDetailDTO) {
  return {
    title: d.title,
    category: d.category,
    categoryTitle: d.categoryTitle,
    mark: d.mark,
    characteristics: d.characteristics,
    includes: d.includes,
    image: d.image,
    guarantee: d.guarantee,
  };
}

/** What the buyer receives, extracted from an LZT item after purchase. */
export interface Credentials {
  login: string | null;
  password: string | null;
  raw: string | null;
  email: { login: string | null; password: string | null; raw: string | null } | null;
  tempEmail: string | null;
  accountLinks: { text: string; link: string }[];
  fetchedAt: string;
}

export function extractCredentials(item: LztItem): Credentials | null {
  const ld = item.loginData;
  const eld = item.emailLoginData;
  const s = (v: unknown) => (v == null || v === "" ? null : String(v));
  const hasLogin = ld && typeof ld === "object" && (ld.login || ld.raw);
  if (!hasLogin) return null;
  return {
    login: s(ld.login),
    password: s(ld.password),
    raw: s(ld.raw),
    email: eld && typeof eld === "object" && (eld.login || eld.raw)
      ? { login: s(eld.login), password: s(eld.password), raw: s(eld.raw) }
      : null,
    tempEmail: s(item.temp_email),
    accountLinks: Array.isArray(item.accountLinks)
      ? item.accountLinks
        .filter((l: LztItem) => typeof l?.link === "string" && /^https:\/\//.test(l.link) && !SOURCE_RE.test(l.link) && !SOURCE_RE.test(String(l.text ?? "")))
        .map((l: LztItem) => ({ text: String(l.text ?? l.link), link: String(l.link) }))
      : [],
    fetchedAt: new Date().toISOString(),
  };
}
