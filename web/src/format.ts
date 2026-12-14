const nf = new Intl.NumberFormat("ru-RU");
export const rub = (n: number) => `${nf.format(Math.round(n * 100) / 100)} ₽`;
export const num = (n: number) => nf.format(n);

export function ago(ts: number | null): string {
  if (!ts) return "";
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} мин назад`;
  if (s < 86400) return `${Math.round(s / 3600)} ч назад`;
  const d = Math.round(s / 86400);
  return d < 30 ? `${d} дн назад` : new Date(ts * 1000).toLocaleDateString("ru-RU");
}

export function dateTime(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

// Stable hue per category mark, for the monogram plates.
export function hueOf(mark: string): number {
  let h = 0;
  for (const c of mark) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
