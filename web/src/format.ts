const nf = new Intl.NumberFormat("ru-RU");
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

// Neon cover gradients per platform; other categories get one from their mark hue.
const GRADIENTS: Record<string, [string, string]> = {
  steam: ["#1b2838", "#4f7cff"],
  fortnite: ["#5b21b6", "#ec4899"],
  riot: ["#9f1239", "#ff4655"],
  mihoyo: ["#b45309", "#fbbf24"],
  telegram: ["#0369a1", "#38bdf8"],
  supercell: ["#1e3a8a", "#f59e0b"],
  epicgames: ["#111827", "#6b7280"],
  battlenet: ["#0c4a6e", "#0ea5e9"],
  ea: ["#7f1d1d", "#f97316"],
  uplay: ["#1e1b4b", "#6366f1"],
  roblox: ["#334155", "#94a3b8"],
  minecraft: ["#14532d", "#4ade80"],
};
export function gradientOf(slug: string | null, mark: string): string {
  const g = slug ? GRADIENTS[slug] : undefined;
  if (g) return `linear-gradient(135deg, ${g[0]}, ${g[1]})`;
  const h = hueOf(mark);
  return `linear-gradient(135deg, hsl(${h} 60% 22%), hsl(${(h + 40) % 360} 85% 58%))`;
}
