// Marketplace markup on top of the LZT price (RUB).
//   markup = clamp(cost * percent / 100, min_markup, max_markup)
//   price  = ceil(cost + markup)

export interface PricingRule {
  markup_percent: number;
  min_markup: number;
  max_markup: number;
}

export const DEFAULT_RULE: PricingRule = { markup_percent: 15, min_markup: 10, max_markup: 5000 };

export function normalizeRule(v: unknown): PricingRule {
  const o = (v ?? {}) as Record<string, unknown>;
  const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const r = {
    markup_percent: num(o.markup_percent, DEFAULT_RULE.markup_percent),
    min_markup: num(o.min_markup, DEFAULT_RULE.min_markup),
    max_markup: num(o.max_markup, DEFAULT_RULE.max_markup),
  };
  return r;
}

export function validateRule(r: PricingRule): string | null {
  if (r.markup_percent < 0 || r.markup_percent > 500) return "Процент наценки должен быть от 0 до 500";
  if (r.min_markup < 0) return "Минимальная наценка не может быть отрицательной";
  if (r.max_markup < r.min_markup) return "Максимальная наценка меньше минимальной";
  if (r.max_markup > 1_000_000) return "Слишком большая максимальная наценка";
  return null;
}

export function markupFor(cost: number, r: PricingRule): number {
  const raw = cost * r.markup_percent / 100;
  return Math.min(Math.max(raw, r.min_markup), r.max_markup);
}

export function priceFor(cost: number, r: PricingRule): number {
  return Math.ceil(cost + markupFor(cost, r));
}

/**
 * Largest LZT cost whose final price is <= `price`, used to translate the
 * user's price filter into LZT pmin/pmax. priceFor is monotonic, so a binary
 * search over integers is exact.
 */
export function maxCostForPrice(price: number, r: PricingRule): number {
  let lo = 0, hi = Math.max(1, Math.ceil(price));
  if (priceFor(hi, r) <= price) return hi;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (priceFor(mid, r) <= price) lo = mid; else hi = mid;
  }
  return lo;
}

/** Smallest LZT cost whose final price is >= `price`. */
export function minCostForPrice(price: number, r: PricingRule): number {
  return maxCostForPrice(price - 1, r) + 1;
}
