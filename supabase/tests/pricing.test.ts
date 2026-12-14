import { assertEquals } from "jsr:@std/assert@1";
import { maxCostForPrice, minCostForPrice, priceFor } from "../functions/api/lib/pricing.ts";

const cents = (v: number) => Math.round(v * 100);

Deno.test("markup is clamped between min and max, rounded up to the cent", () => {
  const r = { markup_percent: 15, min_markup: 0.15, max_markup: 75 };
  assertEquals(priceFor(0.5, r), 0.65);          // 0.075 → min 0.15
  assertEquals(priceFor(12.34, r), 14.20);       // 12.34 * 1.15 = 14.191 → 14.20
  assertEquals(priceFor(1000, r), 1075);         // 150 → max 75
  assertEquals(priceFor(1.2345678, r), 1.42);    // 1.4197... → 1.42
  assertEquals(priceFor(10, { markup_percent: 0, min_markup: 0, max_markup: 0 }), 10); // no float noise
});

Deno.test("price filter translation is exact (in cents)", () => {
  const rules = [
    { markup_percent: 15, min_markup: 0.15, max_markup: 75 },
    { markup_percent: 0, min_markup: 0, max_markup: 0 },
    { markup_percent: 33.3, min_markup: 0.07, max_markup: 1.23 },
  ];
  for (const r of rules) {
    for (let pc = 1; pc < 20000; pc += 37) {
      const p = pc / 100;
      const hi = maxCostForPrice(p, r);
      if (hi > 0) assertEquals(cents(priceFor(hi, r)) <= pc, true);
      assertEquals(cents(priceFor(hi + 0.01, r)) > pc, true);
      const lo = minCostForPrice(p, r);
      assertEquals(cents(priceFor(lo, r)) >= pc, true);
      if (lo > 0.01) assertEquals(cents(priceFor(lo - 0.01, r)) < pc, true);
    }
  }
});
