// Verification of Telegram Mini App initData.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

import { HttpError } from "./http.ts";

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
}

const enc = new TextEncoder();

async function hmac(key: Uint8Array<ArrayBuffer>, data: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

function toHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Returns the verified Telegram user or throws 401. */
export async function verifyInitData(initData: string, botToken: string, maxAgeSeconds: number): Promise<TelegramUser> {
  if (!initData) throw new HttpError(401, "unauthorized", "Откройте приложение из Telegram");
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) throw new HttpError(401, "unauthorized", "Нет подписи Telegram");
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secret = await hmac(enc.encode("WebAppData"), botToken);
  const calc = toHex(await hmac(secret, dataCheckString));
  if (!timingSafeEqual(calc, hash)) throw new HttpError(401, "unauthorized", "Подпись Telegram недействительна");

  const authDate = Number(params.get("auth_date") ?? 0);
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSeconds) {
    throw new HttpError(401, "session_expired", "Сессия устарела, перезапустите приложение");
  }

  const userRaw = params.get("user");
  if (!userRaw) throw new HttpError(401, "unauthorized", "Нет данных пользователя");
  let user: TelegramUser;
  try {
    user = JSON.parse(userRaw);
  } catch {
    throw new HttpError(401, "unauthorized", "Некорректные данные пользователя");
  }
  if (!user?.id || !Number.isSafeInteger(user.id)) throw new HttpError(401, "unauthorized", "Некорректный id");
  return user;
}

/** Builds a signed initData string. Used by tests only. */
export async function signInitData(fields: Record<string, string>, botToken: string): Promise<string> {
  const p = new URLSearchParams(fields);
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  p.set("hash", toHex(await hmac(secret, dcs)));
  return p.toString();
}
