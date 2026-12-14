import { assertEquals } from "jsr:@std/assert@1";
import { maxCostForPrice, minCostForPrice, priceFor } from "../functions/api/lib/pricing.ts";

Deno.test("markup is clamped between min and max", () => {
  const r = { markup_percent: 15, min_markup: 10, max_markup: 500 };
  assertEquals(priceFor(20, r), 30);        // 3 → min 10
  assertEquals(priceFor(1000, r), 1150);    // 15 %
  assertEquals(priceFor(10000, r), 10500);  // 1500 → max 500
});

Deno.test("price filter translation is exact", () => {
  const rules = [
    { markup_percent: 15, min_markup: 10, max_markup: 500 },
    { markup_percent: 0, min_markup: 0, max_markup: 0 },
    { markup_percent: 33.3, min_markup: 7, max_markup: 123 },
  ];
  for (const r of rules) {
    for (let p = 1; p < 6000; p += 7) {
      const hi = maxCostForPrice(p, r);
      if (hi >= 1) assertEquals(priceFor(hi, r) <= p, true);
      assertEquals(priceFor(hi + 1, r) > p, true);
      const lo = minCostForPrice(p, r);
      assertEquals(priceFor(lo, r) >= p, true);
      if (lo > 1) assertEquals(priceFor(lo - 1, r) < p, true);
    }
  }
});
