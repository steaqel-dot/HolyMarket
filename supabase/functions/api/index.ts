// HolyMarket API — single Edge Function, routes by path.
//   /api/me, /api/accounts/*, /api/admin/*, /api/cron/reconcile
// Auth: Telegram Mini App initData in the X-Telegram-Init-Data header.

import * as accounts from "./lib/accounts.ts";
import * as admin from "./lib/admin.ts";
import * as deposits from "./lib/deposits.ts";
import * as sms from "./lib/sms.ts";
import * as rent from "./lib/rent.ts";
import * as stars from "./lib/stars.ts";
import * as smm from "./lib/smm.ts";
import * as media from "./lib/media.ts";
import { authenticate, requireAdmin } from "./lib/auth.ts";
import { corsHeaders, errorResponse, HttpError, json } from "./lib/http.ts";
import { reconcileAll } from "./lib/purchase.ts";
import { rpc } from "./lib/db.ts";
import { getRates } from "./lib/fx.ts";
import { lztDiagnose } from "./lib/lzt.ts";

function routePath(url: URL): string {
  // Supabase passes /api/... (or /functions/v1/api/... locally).
  const p = url.pathname.replace(/^\/functions\/v1/, "").replace(/^\/api/, "");
  return p.replace(/\/+$/, "") || "/";
}

function timingSafeEqual(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const UUID = "([0-9a-f-]{36})";

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  const url = new URL(req.url);
  // The app pins the function next to the database (see web/src/api.ts); not a real parameter.
  url.searchParams.delete("forceFunctionRegion");
  const path = routePath(url);
  const m = req.method;
  let match: RegExpMatchArray | null;

  try {
    // ---- cron (pg_cron → pg_net), shared secret
    if (path === "/cron/reconcile" && m === "POST") {
      const secret = Deno.env.get("CRON_SECRET") || (await rpc<string | null>("hm_cron_secret", {}) ?? "");
      if (!timingSafeEqual(req.headers.get("x-cron-secret") ?? "", secret)) throw new HttpError(401, "unauthorized", "Bad secret");
      const orders = await reconcileAll(20);
      let warm: unknown = null;
      try { warm = await accounts.warmCategories(4); } catch (e) { warm = { error: String(e) }; }
      let scan: unknown = null;
      try { scan = await deposits.scanDeposits(); } catch (e) { console.error("deposit scan", e); scan = { error: String(e) }; }
      let smsOrders: unknown = null;
      try { smsOrders = await sms.reconcileSms(10); } catch (e) { console.error("sms reconcile", e); smsOrders = { error: String(e) }; }
      let rentOut: unknown = null;
      try { rentOut = await rent.reconcileRent(10); } catch (e) { console.error("rent reconcile", e); rentOut = { error: String(e) }; }
      let fragOut: unknown = null;
      try { fragOut = await stars.reconcileFragment(10); } catch (e) { console.error("fragment reconcile", e); fragOut = { error: String(e) }; }
      let smmOut: unknown = null;
      try { smmOut = await smm.reconcileSmm(100); } catch (e) { console.error("smm reconcile", e); smmOut = { error: String(e) }; }
      return json(req, { ...orders, warm, deposits: scan, sms: smsOrders, rent: rentOut, smm: smmOut, fragment: fragOut });
    }

    // ---- SMS4You webhooks: authenticated by the HMAC signature of the body
    if (path === "/webhooks/sms4you" && m === "POST") {
      const r = await sms.webhook(req);
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
    }

    if (path === "/health") return json(req, { ok: true });

    // ---- public metadata (no user data)
    if (path === "/accounts/meta" && m === "GET") return json(req, accounts.meta());
    if (path === "/accounts/counts" && m === "GET") return json(req, await accounts.counts(), 200, { "Cache-Control": "public, max-age=60" });
    if (path === "/media" && m === "GET") return json(req, await media.list(), 200, { "Cache-Control": "public, max-age=30" });

    const user = await authenticate(req);

    if (path === "/me" && m === "GET") {
      return json(req, {
        user: {
          telegramId: user.telegram_id, username: user.username, firstName: user.first_name,
          photoUrl: user.photo_url, balance: user.balance, isAdmin: user.isAdmin,
        },
      });
    }
    if (path === "/rates" && m === "GET") {
      // For showing amounts in Gram (TON). Accounting itself is in USD.
      const r = await getRates();
      return json(req, { tonUsd: r.tonUsd, fetchedAt: r.fetchedAt });
    }
    if (path === "/balance/history" && m === "GET") return json(req, await accounts.balanceHistory(user));

    // ---- wallet & top-ups (TON / USD₮)
    if (path === "/wallet" && m === "GET") return json(req, await deposits.walletInfo(user));
    if (path === "/wallet" && m === "DELETE") return json(req, await deposits.unlinkWallet(user));
    if (path === "/wallet/proof-payload" && m === "POST") return json(req, await deposits.proofPayload(user));
    if (path === "/wallet/link" && m === "POST") return json(req, await deposits.linkWallet(req, user));
    if (path === "/deposits" && m === "POST") return json(req, await deposits.createInvoice(req, user));
    if (path === "/deposits" && m === "GET") return json(req, await deposits.listInvoices(user));
    if ((match = path.match(new RegExp(`^/deposits/${UUID}$`))) && m === "GET") return json(req, await deposits.getInvoice(match[1], user));

    // ---- accounts
    if (path === "/accounts/games" && m === "GET") return json(req, await accounts.games(url));
    if (path === "/accounts/search" && m === "GET") return json(req, await accounts.search(url));
    if ((match = path.match(/^\/accounts\/items\/(\d{1,15})$/)) && m === "GET") return json(req, await accounts.item(Number(match[1])));
    if ((match = path.match(/^\/accounts\/items\/(\d{1,15})\/image$/)) && m === "GET") {
      return json(req, await accounts.itemImage(Number(match[1]), url.searchParams.get("type") ?? ""));
    }
    if (path === "/accounts/purchase" && m === "POST") return json(req, await accounts.buy(req, user));
    if (path === "/accounts/orders" && m === "GET") return json(req, await accounts.orders(url, user));
    if ((match = path.match(new RegExp(`^/accounts/orders/${UUID}$`))) && m === "GET") {
      return json(req, { order: await accounts.orderDto(match[1], user.id, true) });
    }
    if ((match = path.match(new RegExp(`^/accounts/orders/${UUID}/refresh$`))) && m === "POST") {
      return json(req, await accounts.refreshCredentials(match[1], user));
    }
    if ((match = path.match(new RegExp(`^/accounts/orders/${UUID}/code$`))) && m === "POST") {
      return json(req, await accounts.confirmationCode(req, match[1], user));
    }

    // ---- Telegram Stars / Premium (Fragment)
    if (path === "/fragment/meta" && m === "GET") return json(req, await stars.meta(user));
    if (path === "/fragment/quote" && m === "POST") return json(req, await stars.quote(req));
    if (path === "/fragment/orders" && m === "POST") return json(req, await stars.createOrder(req, user));
    if (path === "/fragment/orders" && m === "GET") return json(req, await stars.listOrders(user));
    if ((match = path.match(new RegExp(`^/fragment/orders/${UUID}$`))) && m === "GET") return json(req, await stars.getUserOrder(match[1], user));

    // ---- rent (Marketapp)
    if (path === "/rent/meta" && m === "GET") return json(req, await rent.meta());
    if (path === "/rent/catalog" && m === "GET") return json(req, await rent.catalog(url, user, url.searchParams.get("admin") === "1"));
    if ((match = path.match(/^\/rent\/items\/([0-9a-f]{20})$/)) && m === "GET") return json(req, await rent.itemDetail(match[1]));
    if (path === "/rent/quote" && m === "POST") return json(req, await rent.quote(req, user));
    if (path === "/rent/orders" && m === "POST") return json(req, await rent.createRentOrder(req, user));
    if ((match = path.match(new RegExp(`^/rent/orders/${UUID}$`))) && m === "GET") return json(req, await rent.getUserOrder(match[1], user));
    if (path === "/rent/rentals" && m === "GET") return json(req, await rent.listRentals(user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}$`))) && m === "GET") return json(req, await rent.rentalDetail(match[1], user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/extend/quote$`))) && m === "POST") return json(req, await rent.extendQuote(match[1], req, user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/extend$`))) && m === "POST") return json(req, await rent.extendOrder(match[1], req, user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/login-code$`))) && m === "POST") return json(req, await rent.loginCode(match[1], user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/tonconnect$`))) && m === "POST") return json(req, await rent.tonConnect(match[1], req, user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/tg/connect$`))) && m === "POST") return json(req, await rent.tgConnect(match[1], user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/tg/status$`))) && m === "GET") return json(req, await rent.tgStatus(match[1], user));
    if ((match = path.match(new RegExp(`^/rent/rentals/${UUID}/tg/display$`))) && m === "POST") return json(req, await rent.tgDisplay(match[1], user));

    // ---- «Накрутка» (AutoSMO)
    if (path === "/smm/meta" && m === "GET") return json(req, await smm.meta(user));
    if (path === "/smm/services" && m === "GET") return json(req, await smm.services(url, user));
    if (path === "/smm/quote" && m === "POST") return json(req, await smm.quote(req, user));
    if (path === "/smm/orders" && m === "POST") return json(req, await smm.createOrder(req, user));
    if (path === "/smm/orders" && m === "GET") return json(req, await smm.listOrders(url, user));
    if ((match = path.match(new RegExp(`^/smm/orders/${UUID}$`))) && m === "GET") return json(req, await smm.getOrder(match[1], user));

    // ---- admin
    if (path.startsWith("/admin/")) {
      requireAdmin(user);
      // Pictures
      if (path === "/admin/media" && m === "GET") return json(req, await media.adminList());
      if ((match = path.match(/^\/admin\/media\/([a-z0-9][a-z0-9._-]{1,63})$/))) {
        if (m === "PUT") return json(req, await media.adminPut(req, match[1], user));
        if (m === "DELETE") return json(req, await media.adminDelete(match[1]));
      }
      // AutoSMO (SMM supplier)
      if (path === "/admin/smm/overview" && m === "GET") return json(req, await smm.adminOverview());
      if (path === "/admin/smm/sync" && m === "POST") return json(req, await smm.adminSync());
      if (path === "/admin/smm/settings" && m === "PUT") return json(req, await smm.adminPutSettings(req, user));
      if (path === "/admin/smm/services" && m === "GET") return json(req, await smm.adminServices(url));
      if ((match = path.match(/^\/admin\/smm\/services\/(\d{1,9})$/)) && m === "PUT") return json(req, await smm.adminUpdateService(Number(match[1]), req, user));
      if (path === "/admin/smm/orders" && m === "GET") return json(req, await smm.adminOrders(url));
      if ((match = path.match(new RegExp(`^/admin/smm/orders/${UUID}$`))) && m === "GET") return json(req, await smm.adminOrderDetail(match[1]));
      if ((match = path.match(new RegExp(`^/admin/smm/orders/${UUID}/(check|link|refund|cancel|refill|refill-status)$`))) && m === "POST") {
        return json(req, await smm.adminOrderAction(match[1], match[2], req, user));
      }
      if (path === "/admin/smm/errors" && m === "GET") return json(req, await smm.adminErrors(url));
      // SMS4You (stage 1: admin test orders only, no sales to buyers)
      if (path === "/admin/sms/overview" && m === "GET") return json(req, await sms.overview());
      if (path === "/admin/sms/diagnose" && m === "POST") return json(req, await sms.diagnose());
      if (path === "/admin/sms/catalog/sync" && m === "POST") return json(req, await sms.syncCatalog());
      if (path === "/admin/sms/services" && m === "GET") return json(req, await sms.listServices(url));
      if (path === "/admin/sms/countries" && m === "GET") return json(req, await sms.listCountries(url));
      if ((match = path.match(/^\/admin\/sms\/(services|countries)\/(\d{1,9})$/)) && m === "PUT") {
        return json(req, await sms.setDisabled(match[1] === "services" ? "service" : "country", Number(match[2]), req, user));
      }
      if (path === "/admin/sms/prices" && m === "GET") return json(req, await sms.prices(url));
      if (path === "/admin/sms/orders" && m === "GET") return json(req, await sms.listOrders(url));
      if (path === "/admin/sms/orders" && m === "POST") return json(req, await sms.createTestOrder(req, user));
      if ((match = path.match(new RegExp(`^/admin/sms/orders/${UUID}$`))) && m === "GET") return json(req, await sms.orderDetail(match[1]));
      if ((match = path.match(new RegExp(`^/admin/sms/orders/${UUID}/refresh$`))) && m === "POST") return json(req, await sms.refreshOrder(match[1]));
      if ((match = path.match(new RegExp(`^/admin/sms/orders/${UUID}/(cancel|complete|retry-sms)$`))) && m === "POST") {
        return json(req, await sms.orderAction(match[1], match[2], user));
      }
      if (path === "/admin/sms/errors" && m === "GET") return json(req, await sms.listErrors(url));
      if (path === "/admin/sms/webhooks" && m === "GET") return json(req, await sms.listWebhooks());
      if (path === "/admin/sms/settings" && m === "GET") return json(req, await sms.getSettings());
      if (path === "/admin/sms/settings" && m === "PUT") return json(req, await sms.putSettings(req, user));
      // Fragment Stars / Premium
      if (path === "/admin/fragment/overview" && m === "GET") return json(req, await stars.adminOverview());
      if (path === "/admin/fragment/settings" && m === "PUT") return json(req, await stars.adminPutSettings(req));
      if (path === "/admin/fragment/check" && m === "POST") return json(req, await stars.adminCheck());
      if (path === "/admin/fragment/resume" && m === "POST") return json(req, await stars.adminResume());
      if (path === "/admin/fragment/login/start" && m === "POST") return json(req, await stars.adminLoginStart(req));
      if (path === "/admin/fragment/login/poll" && m === "POST") return json(req, await stars.adminLoginPoll());
      if (path === "/admin/fragment/logout" && m === "POST") return json(req, await stars.adminLogout());
      if (path === "/admin/fragment/orders" && m === "GET") return json(req, await stars.adminOrders(url));
      if ((match = path.match(new RegExp(`^/admin/fragment/orders/${UUID}$`))) && m === "GET") return json(req, await stars.adminOrderDetail(match[1]));
      if ((match = path.match(new RegExp(`^/admin/fragment/orders/${UUID}/(retry|complete|refund|check)$`))) && m === "POST") {
        return json(req, await stars.adminOrderAction(match[1], match[2], req, user));
      }
      if (path === "/admin/fragment/events" && m === "GET") return json(req, await stars.adminEvents(url));
      if (path === "/admin/fragment/errors" && m === "GET") return json(req, await stars.adminErrors());

      // Marketapp rent
      if (path === "/admin/rent/overview" && m === "GET") return json(req, await rent.adminOverview());
      if (path === "/admin/rent/settings" && m === "PUT") return json(req, await rent.adminPutSettings(req, user));
      if (path === "/admin/rent/orders" && m === "GET") return json(req, await rent.adminOrders(url));
      if ((match = path.match(new RegExp(`^/admin/rent/orders/${UUID}$`))) && m === "GET") return json(req, await rent.adminOrderDetail(match[1]));
      if ((match = path.match(new RegExp(`^/admin/rent/orders/${UUID}/(check|refund)$`))) && m === "POST") return json(req, await rent.adminOrderAction(match[1], match[2]));
      if (path === "/admin/rent/rentals" && m === "GET") return json(req, await rent.adminRentals(url));
      if (path === "/admin/rent/errors" && m === "GET") return json(req, await rent.adminErrors(url));
      if (path === "/admin/overview" && m === "GET") return json(req, await admin.overview());
      if (path === "/admin/lzt/diagnose" && m === "POST") return json(req, await lztDiagnose());
      if (path === "/admin/lzt" && m === "GET") return json(req, await admin.lztBalance());
      if (path === "/admin/lzt/deposit-url" && m === "PUT") return json(req, await admin.setLztDepositUrl(req, user));
      if (path === "/admin/lzt/currency" && m === "PUT") return json(req, await admin.setLztCurrency(req));
      if (path === "/admin/payments/config" && m === "GET") return json(req, await deposits.adminGetConfig());
      if (path === "/admin/payments/config" && m === "PUT") return json(req, await deposits.adminPutConfig(req, user));
      if (path === "/admin/payments" && m === "GET") return json(req, await deposits.adminPayments(url));
      if (path === "/admin/payments/scan" && m === "POST") return json(req, await deposits.scanDeposits());
      if ((match = path.match(/^\/admin\/payments\/(\d{1,15})\/credit$/)) && m === "POST") return json(req, await deposits.adminCreditPayment(req, Number(match[1]), user));
      if ((match = path.match(/^\/admin\/payments\/(\d{1,15})\/ignore$/)) && m === "POST") return json(req, await deposits.adminIgnorePayment(req, Number(match[1]), user));
      if (path === "/admin/orders" && m === "GET") return json(req, await admin.listOrders(url));
      if (path === "/admin/orders/reconcile" && m === "POST") return json(req, await admin.reconcileEverything());
      if ((match = path.match(new RegExp(`^/admin/orders/${UUID}$`))) && m === "GET") return json(req, await admin.orderDetail(match[1]));
      if ((match = path.match(new RegExp(`^/admin/orders/${UUID}/reconcile$`))) && m === "POST") return json(req, await admin.reconcile(match[1]));
      if (path === "/admin/errors" && m === "GET") return json(req, await admin.listErrors(url));
      if (path === "/admin/settings" && m === "GET") return json(req, await admin.getSettings());
      if (path === "/admin/settings" && m === "PUT") return json(req, await admin.putSettings(req, user));
      if (path === "/admin/hidden" && m === "GET") return json(req, await admin.listHidden());
      if (path === "/admin/hidden" && m === "POST") return json(req, await admin.hide(req, user));
      if ((match = path.match(/^\/admin\/hidden\/(\d{1,15})$/)) && m === "DELETE") return json(req, await admin.unhide(Number(match[1])));
      if (path === "/admin/users" && m === "GET") return json(req, await admin.findUsers(url));
      if ((match = path.match(new RegExp(`^/admin/users/${UUID}/balance$`))) && m === "POST") {
        return json(req, await admin.adjustBalance(req, match[1], user));
      }
      if ((match = path.match(/^\/admin\/lots\/(\d{1,15})$/)) && m === "GET") return json(req, await admin.lotPreview(Number(match[1])));
    }

    throw new HttpError(404, "not_found", "Маршрут не найден");
  } catch (e) {
    return errorResponse(req, e);
  }
}

if (import.meta.main) Deno.serve(handle);
