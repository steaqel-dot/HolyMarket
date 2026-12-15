// Telegram Stars and Telegram Premium (bought on Fragment by the server).
import { api } from "./api";

export type FragKind = "stars" | "premium";

export interface FragMeta {
  available: boolean;
  kzt_per_usd: number | null;
  own_username: string | null;
  stars: { enabled: boolean; min: number; max: number; presets: number[]; prices: { quantity: number; price_usd: number }[]; per_star_usd: number };
  premium: { enabled: boolean; periods: { months: number; price_usd: number }[] };
}

export type FragStatus = "reserved" | "processing" | "sending" | "manual" | "review" | "completed" | "refunded";
export interface FragOrder {
  id: string; kind: FragKind; recipient: string; recipient_name: string | null; quantity: number;
  price_usd: number; kzt: number | null; status: FragStatus; status_text: string; error: string | null;
  created_at: string; completed_at: string | null;
}

/** Status dot classes shared with the other order lists. */
export const FRAG_CLASS: Record<FragStatus, string> = {
  reserved: "processing", processing: "processing", sending: "processing", manual: "pending_verification",
  review: "pending_verification", completed: "completed", refunded: "refunded",
};

export const fragTitle = (o: Pick<FragOrder, "kind" | "quantity">) =>
  o.kind === "stars" ? `${o.quantity.toLocaleString("ru-RU")} Stars` : `Premium · ${monthsLabel(o.quantity)}`;

export function monthsLabel(m: number) {
  return m === 12 ? "1 год" : `${m} ${m === 3 ? "месяца" : "месяцев"}`;
}

export const kzt = (n: number) => `${Math.ceil(n).toLocaleString("ru-RU")} ₸`;

let metaPromise: Promise<FragMeta> | null = null;
export function fragMeta(): Promise<FragMeta> {
  metaPromise ??= api<FragMeta>("/fragment/meta").catch((e) => { metaPromise = null; throw e; });
  return metaPromise;
}
export function resetFragMeta(): void { metaPromise = null; }

const DONE = new Set<FragStatus>(["completed", "refunded", "manual", "review"]);
/** Polls an order until it is delivered, refunded, or handed to the admin (~2 min at most). */
export async function waitFragOrder(id: string, onUpdate?: (o: FragOrder) => void): Promise<FragOrder> {
  let last: FragOrder | null = null;
  for (let i = 0; i < 40; i++) {
    try {
      last = await api<FragOrder>(`/fragment/orders/${id}`);
      onUpdate?.(last);
      if (DONE.has(last.status)) return last;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return last ?? (await api<FragOrder>(`/fragment/orders/${id}`));
}
