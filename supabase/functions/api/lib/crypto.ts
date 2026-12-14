// AES-256-GCM encryption of purchased account credentials at rest.
// Key: CREDENTIALS_KEY secret, 32 random bytes encoded as base64.

import { HttpError } from "./http.ts";

let cached: CryptoKey | null = null;

function b64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function bytesToB64(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

async function key(): Promise<CryptoKey> {
  if (cached) return cached;
  const raw = Deno.env.get("CREDENTIALS_KEY");
  if (!raw) throw new HttpError(503, "not_configured", "Сервер не настроен: отсутствует CREDENTIALS_KEY");
  const bytes = b64ToBytes(raw.trim());
  if (bytes.length !== 32) throw new HttpError(503, "not_configured", "CREDENTIALS_KEY должен быть 32 байта в base64");
  cached = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  return cached;
}

export async function encryptJson(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(),
    new TextEncoder().encode(JSON.stringify(value))));
  return `v1.${bytesToB64(iv)}.${bytesToB64(ct)}`;
}

export async function decryptJson<T = unknown>(payload: string | null): Promise<T | null> {
  if (!payload) return null;
  const [v, ivB64, ctB64] = payload.split(".");
  if (v !== "v1" || !ivB64 || !ctB64) throw new Error("bad ciphertext");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(ivB64) }, await key(), b64ToBytes(ctB64));
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}
