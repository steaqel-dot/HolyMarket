import { initData } from "./tg";

// Run the function in the database's region (Singapore): one trip from the
// phone instead of a Frankfurt↔Singapore trip for every database query.
const REGION = "ap-southeast-1";
const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, "") ?? "";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  if (!BASE) throw new ApiError(0, "not_configured", "VITE_API_URL не задан при сборке");
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}${path.includes("?") ? "&" : "?"}forceFunctionRegion=${REGION}`, {
      method: opts.method ?? "GET",
      headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network", "Нет соединения. Проверьте интернет и повторите.");
  }
  let data: Record<string, unknown> = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = (data.error ?? {}) as Record<string, unknown>;
    throw new ApiError(res.status, String(err.code ?? "error"), String(err.message ?? `Ошибка ${res.status}`), err);
  }
  return data as T;
}

export function newKey(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

// ------------------------------------------------------------- types
export type Filter =
  | { id: string; label: string; type: "range"; min: string; max: string }
  | { id: string; label: string; type: "toggle"; param: string; value: string }
  | { id: string; label: string; type: "games" };

export interface Category { slug: string; title: string; mark: string; hasGames: boolean; filters: Filter[]; group?: "games" | "social" }
export interface Meta { categories: Category[]; sorts: { id: string; label: string }[] }
export interface Spec { label: string; value: string }

export interface ListItem {
  id: number; title: string; category: string | null; categoryTitle: string | null; mark: string;
  price: number; publishedAt: number | null; views: number | null; guarantee: string | null;
  email: string | null; summary: Spec[]; image: string | null;
}
export interface ItemDetail extends ListItem {
  description: string | null; characteristics: Spec[]; includes: string[]; images: string[];
  imageTypes: string[]; origin: string | null; seller: { name: string; soldCount: number | null } | null;
  available: boolean; unavailableReason: string | null;
}
export interface Me { telegramId: number; username: string | null; firstName: string | null; photoUrl: string | null; balance: number; isAdmin: boolean }

export type OrderStatus = "reserved" | "processing" | "pending_verification" | "completed" | "refunded";
export interface OrderRow {
  id: string; itemId: number; title: string; category: string | null; mark: string; categoryTitle: string | null;
  price: number; status: OrderStatus; statusLabel: string; error: string | null; createdAt: string;
  completedAt: string | null; refundedAt: string | null;
}
export interface Credentials {
  login: string | null; password: string | null; raw: string | null;
  email: { login: string | null; password: string | null; raw: string | null } | null;
  tempEmail: string | null; accountLinks: { text: string; link: string }[]; fetchedAt: string;
}
export interface Order extends OrderRow {
  image: string | null; characteristics: Spec[]; includes: string[]; guarantee: string | null;
  credentials: Credentials | null; credentialsMissing: boolean;
  actions: { emailCode: boolean; steamGuard: boolean; telegramCode?: boolean };
}
