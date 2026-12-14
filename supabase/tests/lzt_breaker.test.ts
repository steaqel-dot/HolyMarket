// LZT circuit breaker: after LZT hangs, reads fail at once instead of each
// waiting for the timeout; purchase requests (tied to an order) still go out.
// Run: TEST_SERVICE_JWT=<jwt> deno test -A supabase/tests/lzt_breaker.test.ts
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";

const REST = Deno.env.get("TEST_POSTGREST_URL") ?? "http://127.0.0.1:3000";
let hang = true;
let hits = 0;
const fake = Deno.serve({ port: 54402, onListen() {} }, async () => {
  hits++;
  if (hang) await new Promise((r) => setTimeout(r, 1500));
  return Response.json({ user: { user_id: 1 } });
});
const shim = Deno.serve({ port: 54322, onListen() {} }, async (req) => {
  const u = new URL(req.url);
  const headers = new Headers(req.headers);
  headers.delete("host");
  const r = await fetch(REST + u.pathname.replace(/^\/rest\/v1/, "") + u.search, {
    method: req.method, headers, body: req.body ? await req.arrayBuffer() : undefined,
  });
  return new Response(r.body, { status: r.status, headers: r.headers });
});
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:54322");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", Deno.env.get("TEST_SERVICE_JWT")!);
Deno.env.set("LZT_API_TOKEN", "t");
Deno.env.set("LZT_API_BASE", "http://127.0.0.1:54402");
Deno.env.set("LZT_BREAKER_MS", "3000");
const { lzt, LztError } = await import("../functions/api/lib/lzt.ts");
const { db } = await import("../functions/api/lib/db.ts");

Deno.test({ name: "LZT circuit breaker", sanitizeOps: false, sanitizeResources: false, async fn() {
  await db().from("lzt_cache").delete().eq("key", "lzt:breaker");
  await assertRejects(() => lzt("/me", { timeoutMs: 300 }), LztError, "не ответил");

  const t0 = Date.now();
  const e = await lzt("/me").catch((x) => x);
  assert(e instanceof LztError && e.kind === "unavailable", "breaker should fail fast");
  assert(Date.now() - t0 < 500, "no waiting while open");
  assertEquals(hits, 1, "no request sent while open");

  hang = false;
  await lzt("/1/fast-buy", { method: "POST", orderId: "00000000-0000-0000-0000-000000000000", body: {} });
  assertEquals(hits, 2, "order requests bypass the breaker");
  await lzt("/me");
  assertEquals(hits, 3, "a success closes the breaker");

  await fake.shutdown();
  await shim.shutdown();
} });
