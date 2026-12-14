import { rpc } from "./db.ts";
import { env, HttpError } from "./http.ts";
import { verifyInitData } from "./telegram.ts";

export interface AppUser {
  id: string;
  telegram_id: number;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  photo_url: string | null;
  balance: number;
  is_blocked: boolean;
  isAdmin: boolean;
}

const INIT_DATA_MAX_AGE = Number(Deno.env.get("INIT_DATA_MAX_AGE") ?? 86400);

export function adminIds(): Set<number> {
  return new Set((Deno.env.get("ADMIN_TELEGRAM_IDS") ?? "").split(",").map((s) => Number(s.trim())).filter(Boolean));
}

export async function authenticate(req: Request): Promise<AppUser> {
  const header = req.headers.get("x-telegram-init-data") ?? "";
  const tg = await verifyInitData(header, env("TELEGRAM_BOT_TOKEN"), INIT_DATA_MAX_AGE);
  const u = await rpc<Record<string, unknown>>("hm_upsert_user", {
    p_telegram_id: tg.id,
    p_username: tg.username ?? null,
    p_first_name: tg.first_name ?? null,
    p_last_name: tg.last_name ?? null,
    p_language_code: tg.language_code ?? null,
    p_photo_url: tg.photo_url ?? null,
  });
  return {
    id: String(u.id),
    telegram_id: Number(u.telegram_id),
    username: (u.username as string) ?? null,
    first_name: (u.first_name as string) ?? null,
    last_name: (u.last_name as string) ?? null,
    photo_url: (u.photo_url as string) ?? null,
    balance: Number(u.balance),
    is_blocked: !!u.is_blocked,
    isAdmin: adminIds().has(Number(u.telegram_id)),
  };
}

export function requireAdmin(u: AppUser) {
  if (!u.isAdmin) throw new HttpError(403, "forbidden", "Доступ только для администраторов");
}
