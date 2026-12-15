// fragment.com client: buying Telegram Stars and gifting Telegram Premium.
//
// Fragment has no public API. This is a port of the mechanism the owner's
// own bot (steaqel-dot/Stars-bot, fragment_buyer.py) has used in production:
// the same JSON endpoint the fragment.com page itself calls
// (POST /api?hash=<page hash>, form-encoded, `method=...`), with the session
// cookies (stel_ssid, stel_token, stel_ton_token) of the shop's Fragment
// login. The methods are exactly the ones that bot uses:
//   stars:   updateStarsBuyState, searchStarsRecipient, initBuyStarsRequest, getBuyStarsLink
//   premium: updatePremiumState, searchPremiumGiftRecipient, initGiftPremiumRequest, getGiftPremiumLink
//   login:   checkTonProofAuth, logIn (with oauth.telegram.org confirming in Telegram)
// The *Link methods return the TON transaction to pay; the shop wallet signs
// it on the server (lib/rentwallet.ts). Nothing here bypasses CAPTCHA, 2FA or
// KYC: a login is confirmed by a person in Telegram, and a KYC request stops
// automatic buying.
//
// Because the endpoint is not a published API it can change without notice:
// every unexpected answer is an error that leaves the money where it is and
// hands the order to the admin.

import { tonProofSign, walletAccount } from "./rentwallet.ts";

const BASE = () => Deno.env.get("FRAGMENT_BASE") ?? "https://fragment.com";
const OAUTH = () => Deno.env.get("FRAGMENT_OAUTH") ?? "https://oauth.telegram.org/auth";
const OAUTH_QS = "client_id=5444323279&origin=https%3A%2F%2Ffragment.com&return_to=https%3A%2F%2Ffragment.com%2F" +
  "&redirect_uri=https%3A%2F%2Ffragment.com%2F&scope=openid%20profile%20telegram%3Abot_access&response_type=post_message";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HTML = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const FORM = "application/x-www-form-urlencoded; charset=UTF-8";
const HASH_RE = /(?:https:\/\/fragment\.com)?\\?\/api\?hash=([a-f0-9]+)/;
const LOGGED_RE = /"logged_in"\s*:\s*true/;
export const USER_RE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
export const REQUIRED_COOKIES = ["stel_ssid", "stel_token", "stel_ton_token"];
// The bot introduces itself to Fragment as a TON Connect wallet, like Tonkeeper.
const DEVICE = {
  platform: "iphone", appName: "Tonkeeper", appVersion: "26.10.1", maxProtocolVersion: 2,
  features: [{ name: "SendTransaction", maxMessages: 255, extraCurrencySupported: true },
    { name: "SignData", types: ["text", "binary", "cell"] }],
};

export type FragErrorKind = "session" | "kyc" | "recipient" | "fragment" | "temp" | "login";

export class FragmentError extends Error {
  constructor(public kind: FragErrorKind, message: string) {
    super(message);
  }
}

export type Cookies = Record<string, string>;

interface Resp { status: number; text: string; setCookies: Record<string, string | null>; location: string }

async function request(method: string, url: string, headers: Record<string, string>, body?: string): Promise<Resp> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(url, { method, headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9", ...headers }, body, redirect: "manual", signal: ctrl.signal });
    const text = await res.text();
    const setCookies: Record<string, string | null> = {};
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split(";");
      const i = pair.indexOf("=");
      if (i <= 0) continue;
      const k = pair.slice(0, i).trim();
      const v = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || v === "deleted" ||
        attrs.some((a) => /^\s*expires=/i.test(a) && Date.parse(a.split("=")[1]) < Date.now());
      setCookies[k] = expired ? null : v;
    }
    return { status: res.status, text, setCookies, location: res.headers.get("location") ?? "" };
  } catch (e) {
    throw new FragmentError("temp", (e as Error).name === "AbortError" ? "Fragment не ответил вовремя" : `Fragment недоступен: ${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

function cookieHeader(c: Cookies): string {
  return Object.entries(c).map(([k, v]) => `${k}=${v}`).join("; ");
}

function pageReason(text: string): string {
  for (const re of [/class="[^"]*(?:error|alert)[^"]*"[^>]*>([\s\S]*?)</i, /<h1[^>]*>([\s\S]*?)<\/h1>/i, /<title[^>]*>([\s\S]*?)<\/title>/i]) {
    const m = text.match(re);
    if (m) {
      const w = m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (w) return w.slice(0, 100);
    }
  }
  return "";
}

export function cleanUsername(s: unknown): string {
  let u = String(s ?? "").trim();
  u = u.replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@/, "").split(/[/?#]/)[0];
  return USER_RE.test(u) ? u : "";
}

// ------------------------------------------------------------ client

export interface Quote { reqId: string; amount: string; recipient: string; name: string }
export interface FragTx {
  address: string; amount: string; payload: string; stateInit: string; validUntil: number;
  from: string; confirmMethod: string; confirmParams: Record<string, string>;
}

const STARS_PAGE = () => BASE() + "/stars/buy";
const PREMIUM_PAGE = () => BASE() + "/premium/gift";

export class FragmentClient {
  hash = "";
  page = STARS_PAGE();
  constructor(public cookies: Cookies) {}

  private headers(page: boolean): Record<string, string> {
    const h: Record<string, string> = { cookie: cookieHeader(this.cookies) };
    if (page) {
      h.accept = HTML;
      h.referer = BASE() + (this.page === PREMIUM_PAGE() ? "/premium" : "/stars");
    } else {
      Object.assign(h, {
        accept: "application/json, text/javascript, */*; q=0.01", "content-type": FORM, origin: BASE(),
        referer: this.page, "x-requested-with": "XMLHttpRequest",
        "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty",
      });
    }
    return h;
  }

  private static check(r: Resp, where: string) {
    if (r.status === 401 || r.status === 403) throw new FragmentError("session", `Fragment: вход устарел (HTTP ${r.status})`);
    if (r.status !== 200) {
      const why = pageReason(r.text);
      throw new FragmentError("temp", `Fragment ${where}: HTTP ${r.status}${why ? ` (${why})` : ""}`);
    }
  }

  /** Opens the product page: API hash, and a check that the session is logged in. */
  async open(): Promise<void> {
    const r = await request("GET", this.page, this.headers(true));
    if (r.status >= 300 && r.status < 400) throw new FragmentError("session", "Fragment: вход устарел");
    FragmentClient.check(r, "страница");
    if (!LOGGED_RE.test(r.text)) throw new FragmentError("session", "Fragment: вход не выполнен");
    const m = r.text.match(HASH_RE);
    if (!m) throw new FragmentError("temp", "Fragment: на странице нет адреса API");
    this.hash = m[1];
  }

  async call(method: string, data: Record<string, string>): Promise<Record<string, unknown>> {
    if (!this.hash) await this.open();
    const body = new URLSearchParams({ ...data, method }).toString();
    const r = await request("POST", `${BASE()}/api?hash=${this.hash}`, this.headers(false), body);
    FragmentClient.check(r, method);
    let j: unknown;
    try { j = JSON.parse(r.text); } catch { throw new FragmentError("temp", `Fragment ${method}: ответ не JSON`); }
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new FragmentError("fragment", `Fragment ${method}: странный ответ`);
    const o = j as Record<string, unknown>;
    if (o.error) {
      const e = String(o.error).slice(0, 200);
      if (/access denied/i.test(e)) throw new FragmentError("session", "Fragment: доступ запрещён, нужен новый вход");
      if (/^bad request/i.test(e)) { this.hash = ""; throw new FragmentError("temp", `Fragment ${method}: ${e}`); }
      throw new FragmentError("fragment", `Fragment: ${e}`);
    }
    return o;
  }

  /** A recipient search: an error from Fragment here is about the query (no such user, already has Premium). */
  private async search(method: string, data: Record<string, string>): Promise<Record<string, unknown>> {
    try {
      return await this.call(method, data);
    } catch (e) {
      if (e instanceof FragmentError && e.kind === "fragment") return {};
      throw e;
    }
  }

  private static rand(): string {
    return String(100_000_000 + Math.floor(Math.random() * 2_000_000_000));
  }

  private static quoteFrom(j: Record<string, unknown>, rec: string, name: string, what: string): Quote {
    const reqId = String(j.req_id ?? "");
    const amount = String(j.amount ?? "").trim();
    if (!/^[\w-]{1,128}$/.test(reqId) || !/^\d+(\.\d+)?$/.test(amount) || Number(amount) <= 0) {
      throw new FragmentError("fragment", `Fragment не выдал цену ${what}`);
    }
    return { reqId, amount, recipient: rec, name: name.slice(0, 64) };
  }

  /** Finds the Stars recipient. null: no such Telegram user. */
  async starsRecipient(username: string): Promise<{ recipient: string; name: string } | null> {
    this.page = STARS_PAGE();
    await this.open();
    await this.call("updateStarsBuyState", { mode: "new", lv: "false", dh: FragmentClient.rand() });
    const j = await this.search("searchStarsRecipient", { query: "@" + username, quantity: "" });
    const f = (j.found && typeof j.found === "object" ? j.found : {}) as Record<string, unknown>;
    const rec = String(f.recipient ?? "");
    return rec ? { recipient: rec, name: String(f.name ?? "") } : null;
  }

  async quoteStars(username: string, stars: number, method: string): Promise<Quote> {
    const r = await this.starsRecipient(username);
    if (!r) throw new FragmentError("recipient", `Fragment не нашёл пользователя @${username}`);
    const j = await this.call("initBuyStarsRequest", { recipient: r.recipient, quantity: String(stars), payment_method: method });
    return FragmentClient.quoteFrom(j, r.recipient, r.name, "звёзд");
  }

  /** Finds the Premium gift recipient. null: no such user, or the user already has Premium. */
  async premiumRecipient(username: string, months: number): Promise<{ recipient: string; name: string } | null> {
    this.page = PREMIUM_PAGE();
    await this.open();
    await this.call("updatePremiumState", { mode: "new", lv: "false", dh: FragmentClient.rand() });
    const j = await this.search("searchPremiumGiftRecipient", { query: "@" + username, months: String(months) });
    const f = (j.found && typeof j.found === "object" ? j.found : {}) as Record<string, unknown>;
    const rec = String(f.recipient ?? "");
    return rec ? { recipient: rec, name: String(f.name ?? "") } : null;
  }

  async quotePremium(username: string, months: number, method: string): Promise<Quote> {
    const r = await this.premiumRecipient(username, months);
    if (!r) throw new FragmentError("recipient", `Fragment не нашёл @${username} или у него уже есть Premium`);
    const j = await this.call("initGiftPremiumRequest", { recipient: r.recipient, months: String(months), payment_method: method });
    return FragmentClient.quoteFrom(j, r.recipient, r.name, "Premium");
  }

  /** The TON transaction Fragment wants paid for the request. */
  async link(reqId: string, kind: "stars" | "premium"): Promise<FragTx> {
    const account = await walletAccount();
    const j = await this.call(kind === "premium" ? "getGiftPremiumLink" : "getBuyStarsLink", {
      account: JSON.stringify(account), device: JSON.stringify(DEVICE), transaction: "1", id: reqId, show_sender: "0",
    });
    if (j.need_verify) throw new FragmentError("kyc", "Fragment требует верификацию (KYC) аккаунта");
    const tx = j.transaction as Record<string, unknown> | undefined;
    if (!tx || typeof tx !== "object") throw new FragmentError("fragment", "Fragment не выдал транзакцию");
    if (tx.evm) throw new FragmentError("fragment", "Fragment предложил оплату не в сети TON");
    const msgs = tx.messages;
    if (!Array.isArray(msgs) || msgs.length !== 1 || !msgs[0] || typeof msgs[0] !== "object") {
      throw new FragmentError("fragment", "Fragment: ожидалась одна выплата в транзакции");
    }
    const m = msgs[0] as Record<string, unknown>;
    const amount = String(m.amount ?? ""), address = String(m.address ?? ""), payload = String(m.payload ?? "");
    if (!/^\d+$/.test(amount) || !address || !payload) throw new FragmentError("fragment", "Fragment: неполная транзакция");
    const params: Record<string, string> = {};
    if (j.confirm_params && typeof j.confirm_params === "object") {
      for (const [k, v] of Object.entries(j.confirm_params as Record<string, unknown>)) {
        if (/^[A-Za-z_]{1,30}$/.test(k) && !["method", "account", "device", "boc"].includes(k)) params[k] = String(v);
      }
    }
    return {
      address, amount, payload, stateInit: String(m.stateInit ?? m.state_init ?? ""),
      validUntil: Number(tx.validUntil ?? 0) || 0, from: String(tx.from ?? ""),
      confirmMethod: String(j.confirm_method ?? ""), confirmParams: params,
    };
  }

  /** Tells Fragment the signed transaction, as the site does after the wallet signs. */
  async confirm(tx: FragTx, boc: string): Promise<void> {
    if (!/^[A-Za-z]{1,40}$/.test(tx.confirmMethod)) return;
    const account = await walletAccount();
    await this.call(tx.confirmMethod, { ...tx.confirmParams, account: JSON.stringify(account), device: JSON.stringify(DEVICE), boc });
  }
}

// -------------------------------------------------------------- login
//
// Logging the shop into Fragment, as a browser would but from the server:
//   1) fragment.com home: API hash and a ton_proof challenge; the shop wallet
//      signs it (checkTonProofAuth) so Fragment links the wallet;
//   2) oauth.telegram.org: a login request for the admin's phone number;
//      Telegram asks the admin to confirm in the app (or a t.me link);
//   3) once confirmed, logIn on Fragment with the authorisation Telegram returns.
// The state between steps (cookies, hash, token) is kept encrypted in the DB
// by the caller; nothing here is a password.

export interface LoginState {
  jar: Record<string, Cookies>; // host -> cookies
  hash: string;
  qtoken: string;
  mode: "phone" | "link";
  startedAt: number;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

async function req(st: LoginState, method: string, url: string, headers: Record<string, string>, body?: string): Promise<Resp> {
  const host = hostOf(url);
  const jar = st.jar[host] ??= {};
  const h = { ...headers };
  if (Object.keys(jar).length) h.cookie = cookieHeader(jar);
  const r = await request(method, url, h, body);
  for (const [k, v] of Object.entries(r.setCookies)) {
    if (v === null) delete jar[k];
    else jar[k] = v;
  }
  return r;
}

function jsonAfter(text: string, marker: string): Record<string, unknown> {
  const i = text.indexOf(marker);
  const j = i >= 0 ? text.indexOf("{", i) : -1;
  if (j < 0) return {};
  // Find the matching closing brace (strings aware).
  let depth = 0, inStr = false, esc = false;
  for (let k = j; k < text.length; k++) {
    const c = text[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { const o = JSON.parse(text.slice(j, k + 1)); return o && typeof o === "object" ? o : {}; } catch { return {}; }
    }
  }
  return {};
}

async function loginApi(st: LoginState, method: string, data: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await req(st, "POST", `${BASE()}/api?hash=${st.hash}`, {
    accept: "application/json, text/javascript, */*; q=0.01", "content-type": FORM, origin: BASE(),
    referer: BASE() + "/", "x-requested-with": "XMLHttpRequest",
  }, new URLSearchParams({ ...data, method }).toString());
  if (r.status !== 200) throw new FragmentError("login", `Fragment (${method}): HTTP ${r.status}`);
  let j: unknown = {};
  try { j = JSON.parse(r.text); } catch { /* not json */ }
  if (j && typeof j === "object" && (j as Record<string, unknown>).error) {
    throw new FragmentError("login", `Fragment: ${String((j as Record<string, unknown>).error).slice(0, 200)}`);
  }
  return (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
}

async function connectWallet(st: LoginState): Promise<void> {
  const r = await req(st, "GET", BASE() + "/", { accept: HTML });
  if (r.status !== 200) throw new FragmentError("login", `fragment.com не открылся (HTTP ${r.status})`);
  const api = String(jsonAfter(r.text, "ajInit(").apiUrl ?? "");
  const m = api.match(HASH_RE) ?? r.text.match(HASH_RE);
  if (!m) throw new FragmentError("login", "на fragment.com не найден адрес API");
  st.hash = m[1];
  const nonce = String(jsonAfter(r.text, "Wallet.init(").ton_proof ?? "");
  if (!nonce) throw new FragmentError("login", "Fragment не выдал запрос на подключение кошелька");
  const proof = await tonProofSign(nonce, Math.floor(Date.now() / 1000), "fragment.com");
  await loginApi(st, "checkTonProofAuth", {
    account: JSON.stringify(await walletAccount()), device: JSON.stringify(DEVICE), proof: JSON.stringify(proof),
  });
}

/** Step 1: links the shop wallet and asks Telegram to confirm the login. */
export async function loginStart(phone: string): Promise<{ state: LoginState; link: string | null }> {
  const st: LoginState = { jar: { [hostOf(BASE())]: { stel_dt: "-180" } }, hash: "", qtoken: "", mode: "phone", startedAt: Date.now() };
  await connectWallet(st);
  const digits = phone.replace(/\D/g, "");
  if (digits) {
    if (digits.length < 7 || digits.length > 15) throw new FragmentError("login", "Номер телефона не похож на настоящий");
    const page = `${OAUTH()}?${OAUTH_QS}&phone_login=1`;
    await req(st, "GET", page, { accept: HTML });
    const r = await req(st, "POST", `${OAUTH()}/request?${OAUTH_QS}`, {
      "content-type": FORM, origin: new URL(OAUTH()).origin, referer: page, "x-requested-with": "XMLHttpRequest",
    }, new URLSearchParams({ phone: digits }).toString());
    const tok = r.text.trim().replace(/^"|"$/g, "").trim();
    if (r.status !== 200 || !tok || tok.toLowerCase() === "false" || /expired/i.test(tok) || tok.length > 100) {
      throw new FragmentError("login", `Telegram не принял номер (${tok && tok.length <= 100 ? tok : "HTTP " + r.status})`);
    }
    st.qtoken = tok.toLowerCase() === "true" ? "" : tok;
    st.mode = "phone";
    return { state: st, link: null };
  }
  const r = await req(st, "GET", `${OAUTH()}?${OAUTH_QS}&quick_auth=new`, { accept: HTML });
  const m = r.text.match(/setToken\('([^']+)'\)/);
  if (r.status !== 200 || !m) throw new FragmentError("login", "Telegram не выдал ссылку для входа");
  st.qtoken = m[1];
  st.mode = "link";
  return { state: st, link: "https://t.me/oauth?startapp=" + encodeURIComponent(st.qtoken) };
}

function loginStatus(text: string): string {
  const t = text.trim();
  if (t === "true") return "confirmed";
  let j: unknown;
  try { j = JSON.parse(t); } catch { return ""; }
  if (j === true) return "confirmed";
  if (!j || typeof j !== "object") return "";
  const o = j as Record<string, unknown>;
  const st = String(o.status ?? "").toLowerCase();
  if (st === "refresh" && o.qtoken) return "refresh:" + String(o.qtoken);
  if (["declined", "rejected", "cancelled", "canceled"].includes(st)) return "declined";
  return st;
}

const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

function b64urlDecode(s: string): string {
  return atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
}
function b64urlEncode(s: string): string {
  return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The login data exactly as fragment.com builds it from an id_token. */
function fragmentAuth(idToken: string): string {
  const parts = idToken.split(".");
  if (parts.length !== 3) return "";
  try {
    const user = JSON.parse(b64urlDecode(parts[1]));
    return btoa(encodeURIComponent(JSON.stringify({ id_token: idToken, user })));
  } catch {
    return "";
  }
}

function valuesAfter(text: string, key: string): unknown[] {
  const out: unknown[] = [];
  const re = new RegExp(`"${key}"\\s*:\\s*`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const rest = text.slice(m.index + m[0].length);
    if (rest.startsWith("{")) {
      const o = jsonAfter(rest, "");
      if (Object.keys(o).length) out.push(o);
    } else if (rest.startsWith('"')) {
      const s = rest.match(/^"((?:[^"\\]|\\.)*)"/);
      if (s) { try { out.push(JSON.parse(`"${s[1]}"`)); } catch { /* skip */ } }
    }
  }
  return out;
}

/** Every form of the Telegram authorisation found in a response, most reliable first. */
export function authCandidates(text: string): string[] {
  const out: [number, string][] = [];
  for (const m of text.matchAll(/auth_result['"]?\s*,\s*['"]?result['"]?\s*:\s*/g)) {
    const rest = text.slice((m.index ?? 0) + m[0].length);
    let value: unknown = null;
    if (rest.startsWith("{")) value = jsonAfter(rest, "");
    else {
      const s = rest.match(/^"((?:[^"\\]|\\.)*)"/);
      if (s) { try { value = JSON.parse(`"${s[1]}"`); } catch { /* skip */ } }
    }
    if (value === null || value === "" || (typeof value === "object" && !Object.keys(value as object).length)) continue;
    if (typeof value === "string" && fragmentAuth(value)) out.push([0, fragmentAuth(value)]);
    const raw = JSON.stringify(value);
    out.push([1, b64urlEncode(raw)]);
    out.push([1, btoa(unescape(encodeURIComponent(raw)))]);
  }
  for (const m of text.matchAll(/tgAuthResult(?:=|%3D|\\u003d)([A-Za-z0-9_-]+)(={0,2})/g)) {
    let empty = false;
    try { const v = JSON.parse(b64urlDecode(m[1])); empty = v === false || v === null || v === ""; } catch { /* not json */ }
    if (!empty) out.push([2, m[1]]);
  }
  for (const key of ["result", "user", "auth_data", "authData", "tgAuthResult", "auth", "id_token"]) {
    for (const v of valuesAfter(text, key)) {
      if (v && typeof v === "object" && (v as Record<string, unknown>).id && (v as Record<string, unknown>).hash) {
        const raw = JSON.stringify(v);
        out.push([3, b64urlEncode(raw)], [3, raw]);
      } else if (typeof v === "string" && /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(v)) {
        const fa = fragmentAuth(v);
        if (fa) out.push([0, fa]);
        out.push([3, v]);
      }
    }
  }
  for (const m of text.matchAll(JWT_RE)) {
    const fa = fragmentAuth(m[0]);
    if (fa) out.push([0, fa]);
    out.push([3, m[0]]);
  }
  const seen = new Set<string>();
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((v) => (seen.has(v) ? false : (seen.add(v), true)));
}

/**
 * Step 2, called repeatedly: checks whether the admin confirmed the login.
 * Returns the Fragment cookies once logged in, "pending" while waiting.
 */
export async function loginPoll(st: LoginState): Promise<{ status: "pending" } | { status: "done"; cookies: Cookies }> {
  const q = st.qtoken ? "&qtoken=" + encodeURIComponent(st.qtoken) : "";
  const ajax = { "content-type": FORM, origin: new URL(OAUTH()).origin, "x-requested-with": "XMLHttpRequest" };
  const r = await req(st, "POST", `${OAUTH()}/login?${OAUTH_QS}${q}`, ajax, "");
  const s = loginStatus(r.text);
  if (s === "declined") throw new FragmentError("login", "Вход отклонён в Telegram");
  if (s.startsWith("refresh:")) { st.qtoken = s.slice(8); return { status: "pending" }; }
  if (s !== "confirmed") return { status: "pending" };

  const cands = authCandidates(r.text);
  const q2 = st.qtoken ? "&qtoken=" + encodeURIComponent(st.qtoken) : "";
  const attempts: [string, string, Record<string, string>, string | undefined][] = [
    ["GET", `${OAUTH()}/push?${OAUTH_QS}`, { accept: HTML }, undefined],
    ["GET", `${OAUTH()}/push?${OAUTH_QS}${q2}`, { accept: HTML }, undefined],
    ["POST", `${OAUTH()}/get?${OAUTH_QS}${q2}`, ajax, ""],
    ["GET", `${OAUTH()}/auth?${OAUTH_QS}`, { accept: HTML }, undefined],
    ["GET", `${OAUTH()}?${OAUTH_QS}`, { accept: HTML }, undefined],
  ];
  for (const [method, url, headers, body] of attempts) {
    if (cands.length >= 1 && cands.some((c) => !c.startsWith("eyJ"))) break;
    try {
      const x = await req(st, method, url, headers, body);
      for (const c of authCandidates(x.text + " " + x.location)) if (!cands.includes(c)) cands.push(c);
    } catch { /* try the next */ }
  }
  if (!cands.length) throw new FragmentError("login", "Telegram не вернул данные входа, попробуйте ещё раз");
  const fragHost = hostOf(BASE());
  const cookies = () => Object.fromEntries(Object.entries(st.jar[fragHost] ?? {}).filter(([k]) => k.startsWith("stel_")));
  const errors: string[] = [];
  for (const value of cands.slice(0, 8)) {
    try {
      await loginApi(st, "logIn", { auth: value });
    } catch (e) {
      errors.push((e as Error).message.replace("Fragment: ", "").slice(0, 60));
      continue;
    }
    if (cookies().stel_token) break;
  }
  if (!cookies().stel_token) throw new FragmentError("login", `Fragment не принял вход (${errors.slice(0, 3).join("; ") || "нет ответа"})`);
  if (!cookies().stel_ton_token) {
    await connectWallet(st);
    if (!cookies().stel_ton_token) throw new FragmentError("login", "Fragment не подключил кошелёк магазина");
  }
  // The session must open the Stars page as logged in.
  let last: unknown = null;
  for (let i = 0; i < 3; i++) {
    try {
      await new FragmentClient(cookies()).open();
      return { status: "done", cookies: cookies() };
    } catch (e) {
      if (e instanceof FragmentError && e.kind === "session") throw new FragmentError("login", "После входа Fragment не видит аккаунт");
      last = e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new FragmentError("login", `После входа страница Fragment не открылась: ${(last as Error)?.message ?? ""}`);
}

/** Parses FRAGMENT_COOKIES (JSON object or "k=v; k=v") into the stel_* cookies. */
export function parseCookies(raw: string | undefined | null): Cookies {
  const s = String(raw ?? "").trim();
  if (!s) return {};
  let pairs: [string, string][] = [];
  if (s.startsWith("{")) {
    try { pairs = Object.entries(JSON.parse(s)).map(([k, v]) => [k, String(v)]); } catch { return {}; }
  } else {
    pairs = s.split(";").map((p) => p.trim().split("=")).filter((p) => p.length >= 2).map((p) => [p[0].trim(), p.slice(1).join("=").trim()]);
  }
  return Object.fromEntries(pairs.filter(([k, v]) => k.startsWith("stel_") && /^[\w%.-]+$/.test(v)));
}
