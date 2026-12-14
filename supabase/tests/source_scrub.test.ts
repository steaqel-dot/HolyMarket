// Buyers must not see where lots come from.
import { assertEquals } from "jsr:@std/assert@1";
import { scrubSource, SOURCE_RE } from "../functions/api/lib/mapper.ts";

Deno.test("seller text loses lines naming the source marketplace", () => {
  const text = "Prime, 1200 часов\nКуплен на lzt.market в 2022\nЕсть почта\nlolz.live/seller";
  assertEquals(scrubSource(text), "Prime, 1200 часов\nЕсть почта");
});

Deno.test("source names are recognised in any case", () => {
  for (const s of ["LZT.Market", "Lolz", "zelenka.guru", "Лолз", "маркет"]) assertEquals(SOURCE_RE.test(s), true, s);
  assertEquals(SOURCE_RE.test("Steam Guard"), false);
});
