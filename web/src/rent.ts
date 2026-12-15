// Types and helpers for the Telegram rent section (Marketapp, server side).
import { api } from "./api";

export type RentCategory = "numbers" | "usernames" | "gifts";

export interface RentMeta {
  categories: { slug: RentCategory; title: string; enabled: boolean; after_end: string }[];
  available: boolean;
}

export interface RentItem {
  id: string; category: RentCategory; name: string; image: string | null;
  attributes: { name: string; value: string }[];
  min_days: number; max_days: number; per_day_usd: number; from_usd: number; approx: boolean;
  cost_per_day_usd?: number;
}

export interface RentOrder {
  id: string; kind: "rent" | "extend"; category: RentCategory; name: string; image: string | null; days: number;
  price_usd: number; status: "reserved" | "sending" | "sent" | "completed" | "refunded" | "review";
  status_text: string; rental_id: string | null; end_time: string | null; error: string | null; created_at: string;
}

export interface Rental {
  id: string; category: RentCategory; title: string; name: string; image: string | null;
  attributes: { name: string; value: string }[]; status: "active" | "ended" | "ended_early";
  started_at: string; end_time: string; total_days: number; days_left: number; ending_soon: boolean;
  can_extend: boolean; after_end: string; actions: ("login_code" | "tonconnect" | "telegram")[];
  orders?: RentOrder[];
}

export const RENT_MARK: Record<RentCategory, string> = { numbers: "+888", usernames: "@", gifts: "🎁" };
export const RENT_SHORT: Record<RentCategory, string> = { numbers: "Номера", usernames: "Юзернеймы", gifts: "Подарки" };
export const RENT_SUB: Record<RentCategory, string> = {
  numbers: "Номер +888 для входа в Telegram без SIM",
  usernames: "Короткий @юзернейм для профиля или канала",
  gifts: "Коллекционный подарок в вашем профиле",
};

export const ORDER_CLASS: Record<RentOrder["status"], string> = {
  reserved: "processing", sending: "processing", sent: "processing", review: "pending_verification",
  completed: "completed", refunded: "refunded",
};

let metaPromise: Promise<RentMeta> | null = null;
export function rentMeta(): Promise<RentMeta> {
  metaPromise ??= api<RentMeta>("/rent/meta").catch((e) => { metaPromise = null; throw e; });
  return metaPromise;
}
/** Forget cached meta (after the admin changes categories). */
export function resetRentMeta(): void { metaPromise = null; }

const FINAL = new Set(["completed", "refunded", "review"]);
/** Polls an order until it settles (or ~90 s pass). */
export async function waitOrder(id: string, onUpdate?: (o: RentOrder) => void): Promise<RentOrder> {
  let last: RentOrder | null = null;
  for (let i = 0; i < 36; i++) {
    try {
      last = await api<RentOrder>(`/rent/orders/${id}`);
      onUpdate?.(last);
      if (FINAL.has(last.status)) return last;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 2500));
  }
  return last ?? (await api<RentOrder>(`/rent/orders/${id}`));
}

export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}
export const daysLabel = (n: number) => `${n} ${plural(n, "день", "дня", "дней")}`;

export function endDate(iso: string) {
  return new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}
