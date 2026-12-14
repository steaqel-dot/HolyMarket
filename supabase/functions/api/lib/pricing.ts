// Marketplace markup on top of the LZT price, in USD.
//   cost   = LZT rub_price / RUB-per-USD   (see fx.ts)
//   markup = clamp(cost * percent / 100, min_markup, max_markup)
//   price  = cost + markup, rounded up to the cent

export interface PricingRule {
  markup_percent: number;
  min_markup: number;
  max_markup: number;
}

export const DEFAULT_RULE: PricingRule = { markup_percent: 15, min_markup: 0.15, max_markup: 75 };

export function normalizeRule(v: unknown): PricingRule {
  const o = (v ?? {}) as Record<string, unknown>;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  return {
    markup_percent: num(o.markup_percent, DEFAULT_RULE.markup_percent),
    min_markup: num(o.min_markup, DEFAULT_RULE.min_markup),
    max_markup: num(o.max_markup, DEFAULT_RULE.max_markup),
  };
}

export function validateRule(r: PricingRule): string | null {
  if (r.markup_percent < 0 || r.markup_percent > 500) return "Процент наценки должен быть от 0 до 500";
  if (r.min_markup < 0) return "Минимальная наценка не может быть отрицательной";
  if (r.max_markup < r.min_markup) return "Максимальная наценка меньше минимальной";
  if (r.max_markup > 100_000) return "Слишком большая максимальная наценка";
  return null;
}

export function markupFor(cost: number, r: PricingRule): number {
  const raw = cost * r.markup_percent / 100;
  return Math.min(Math.max(raw, r.min_markup), r.max_markup);
}

/** Rounds a USD amount up to whole cents (tolerant to float noise). */
export function ceilCents(v: number): number {
  return Math.ceil(Math.round(v * 1e6) / 1e4) / 100;
}

export function priceFor(cost: number, r: PricingRule): number {
  return ceilCents(cost + markupFor(cost, r));
}

/**
 * Largest cost (USD, in cents) whose final price is <= `price`, used to
 * translate the user's price filter into LZT pmin/pmax. priceFor is
 * monotonic, so a binary search over cents is exact.
 */
export function maxCostForPrice(price: number, r: PricingRule): number {
  const target = Math.round(price * 100);
  let lo = 0, hi = Math.max(1, target);
  if (Math.round(priceFor(hi / 100, r) * 100) <= target) return hi / 100;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (Math.round(priceFor(mid / 100, r) * 100) <= target) lo = mid; else hi = mid;
  }
  return lo / 100;
}

/** Smallest cost (USD) whose final price is >= `price`. */
export function minCostForPrice(price: number, r: PricingRule): number {
  return Math.round(maxCostForPrice(price - 0.01, r) * 100 + 1) / 100;
}
