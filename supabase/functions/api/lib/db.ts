import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  if (client) return client;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new HttpError(503, "not_configured", "Нет доступа к базе данных");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/** Calls an RPC and maps `raise exception 'code'` to the code string. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) {
    const code = (error.message ?? "").trim();
    const e = new Error(code) as Error & { dbCode?: string };
    e.dbCode = code;
    throw e;
  }
  return data as T;
}

export function dbErrorCode(e: unknown): string | undefined {
  return (e as { dbCode?: string })?.dbCode;
}

export async function getSetting<T>(key: string): Promise<T | null> {
  const { data, error } = await db().from("app_settings").select("value").eq("key", key).maybeSingle();
  if (error) throw error;
  return (data?.value as T) ?? null;
}
