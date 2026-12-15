// «Накрутка»: types shared by the buyer screen, purchases and the admin.
import { api } from "./api";

export type SmmPlatform = "telegram" | "instagram" | "tiktok" | "youtube";
export const SMM_PLATFORMS: SmmPlatform[] = ["telegram", "instagram", "tiktok", "youtube"];
export const SMM_TITLE: Record<SmmPlatform, string> = { telegram: "Telegram", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube" };
export const SMM_HINT: Record<SmmPlatform, string> = {
  telegram: "https://t.me/канал или @канал",
  instagram: "https://instagram.com/профиль или ссылка на пост",
  tiktok: "https://tiktok.com/@профиль или ссылка на видео",
  youtube: "https://youtube.com/@канал или ссылка на видео",
};

export interface SmmMeta { enabled: boolean; platforms: { id: SmmPlatform; title: string; count: number }[] }
export interface SmmService {
  id: number; name: string; description: string | null; category: string; platform: SmmPlatform;
  min: number; max: number; per1000: number; minPrice: number; refill: boolean; cancel: boolean;
}
export interface SmmOrder {
  id: string; service: string; serviceId: number; platform: SmmPlatform; link: string; quantity: number;
  price: number; refunded: number; status: string; statusLabel: string;
  progress: { delivered: number; remains: number | null } | null; startCount: number | null;
  error: string | null; createdAt: string; completedAt: string | null;
}

export const SMM_CLASS: Record<string, string> = {
  reserved: "warn", sending: "warn", placed: "warn", review: "warn",
  completed: "ok", partial: "ok", canceled: "neg", refunded: "neg",
};

let metaP: Promise<SmmMeta> | null = null;
export function smmMeta(): Promise<SmmMeta> {
  metaP ??= api<SmmMeta>("/smm/meta").catch((e) => { metaP = null; throw e; });
  return metaP;
}

/** Same rounding as the server: up to the cent, not below the minimum order price. */
export function smmPrice(s: Pick<SmmService, "per1000" | "minPrice">, qty: number): number {
  return Math.max(Math.ceil(Math.round(s.per1000 * qty / 1000 * 1e6) / 1e4) / 100, s.minPrice);
}

export const fmtQty = (n: number) => n.toLocaleString("ru-RU");
