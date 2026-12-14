// Small HTTP helpers shared by all routes.

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*")
  .split(",").map((s) => s.trim()).filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED_ORIGINS.includes("*") ? "*" : (ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] ?? "");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-telegram-init-data, x-cron-secret",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(req), ...extra },
  });
}

export function errorResponse(req: Request, e: unknown): Response {
  if (e instanceof HttpError) {
    return json(req, { error: { code: e.code, message: e.message, ...(e.details ?? {}) } }, e.status);
  }
  console.error("unhandled", e);
  return json(req, { error: { code: "internal", message: "Внутренняя ошибка сервера" } }, 500);
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const text = await req.text();
    if (text.length > 64_000) throw new HttpError(413, "payload_too_large", "Слишком большой запрос");
    return (text ? JSON.parse(text) : {}) as T;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "bad_json", "Некорректный JSON");
  }
}

export function intParam(v: string | null | undefined, opts: { min?: number; max?: number } = {}): number | undefined {
  if (v == null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new HttpError(400, "bad_param", `Некорректное число: ${v}`);
  if (opts.min != null && n < opts.min) throw new HttpError(400, "bad_param", `Значение меньше ${opts.min}`);
  if (opts.max != null && n > opts.max) throw new HttpError(400, "bad_param", `Значение больше ${opts.max}`);
  return n;
}

export function env(name: string, required = true): string {
  const v = Deno.env.get(name);
  if (!v && required) throw new HttpError(503, "not_configured", `Сервер не настроен: отсутствует ${name}`);
  return v ?? "";
}
