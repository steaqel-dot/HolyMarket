// Owner-uploaded pictures: slot → public URL in the Storage bucket "media".
// Upload and delete are admin-only; the map itself is public (no user data).

import { db } from "./db.ts";
import { HttpError } from "./http.ts";
import type { AppUser } from "./auth.ts";

const BUCKET = "media";
const MAX_BYTES = 1_500_000;
const TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const SLOT_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

interface Row { slot: string; path: string; url: string; bytes: number; width: number | null; height: number | null; updated_at: string }

function checkSlot(slot: string) {
  if (!SLOT_RE.test(slot)) throw new HttpError(400, "bad_slot", "Неизвестное место для картинки");
}

/** Public map slot → URL. */
export async function list() {
  const { data, error } = await db().from("media").select("slot, url");
  if (error) throw error;
  const media: Record<string, string> = {};
  for (const r of (data ?? []) as Pick<Row, "slot" | "url">[]) media[r.slot] = r.url;
  return { media };
}

/** Admin view with sizes and dates. */
export async function adminList() {
  const { data, error } = await db().from("media").select("slot, url, bytes, width, height, updated_at").order("slot");
  if (error) throw error;
  return { items: data ?? [] };
}

function magicType(b: Uint8Array): string | null {
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  return null;
}

/** Body: { data: base64, width?, height? }. The browser already resized it. */
export async function adminPut(req: Request, slot: string, admin: AppUser) {
  checkSlot(slot);
  const text = await req.text();
  if (text.length > MAX_BYTES * 1.4 + 1000) throw new HttpError(413, "too_large", "Картинка больше 1,5 МБ");
  let body: { data?: unknown; width?: unknown; height?: unknown };
  try { body = JSON.parse(text); } catch { throw new HttpError(400, "bad_json", "Некорректный запрос"); }
  if (typeof body.data !== "string" || !body.data) throw new HttpError(400, "no_file", "Нет файла");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(body.data), (c) => c.charCodeAt(0)); } catch { throw new HttpError(400, "bad_file", "Файл повреждён"); }
  if (bytes.length > MAX_BYTES) throw new HttpError(413, "too_large", "Картинка больше 1,5 МБ");
  const type = magicType(bytes);
  if (!type) throw new HttpError(400, "bad_type", "Нужна картинка WebP, JPEG или PNG");
  const dim = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 10000 ? v : null);

  // New object per upload: URLs are immutable, so caches never show a stale picture.
  const path = `${slot}/${Date.now()}.${TYPES[type]}`;
  const up = await db().storage.from(BUCKET).upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
  if (up.error) throw new HttpError(502, "upload_failed", "Не удалось сохранить картинку");
  const url = db().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

  const { data: old } = await db().from("media").select("path").eq("slot", slot).maybeSingle<{ path: string }>();
  const { error } = await db().from("media").upsert({
    slot, path, url, bytes: bytes.length, width: dim(body.width), height: dim(body.height),
    updated_at: new Date().toISOString(), updated_by: admin.telegram_id,
  });
  if (error) {
    await db().storage.from(BUCKET).remove([path]);
    throw error;
  }
  if (old?.path && old.path !== path) await db().storage.from(BUCKET).remove([old.path]);
  return { slot, url };
}

export async function adminDelete(slot: string) {
  checkSlot(slot);
  const { data: old } = await db().from("media").select("path").eq("slot", slot).maybeSingle<{ path: string }>();
  if (!old) return { slot, deleted: false };
  const { error } = await db().from("media").delete().eq("slot", slot);
  if (error) throw error;
  await db().storage.from(BUCKET).remove([old.path]);
  return { slot, deleted: true };
}
