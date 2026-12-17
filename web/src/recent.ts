// Lots the user opened on this device, newest first: the home page shows
// them as «Вы смотрели». Only what a card needs is kept.
import type { ListItem } from "./api";

const KEY = "hm.viewed.v1";
const MAX = 12;

export type Viewed = Pick<ListItem, "id" | "title" | "category" | "categoryTitle" | "mark" | "price" | "image" | "guarantee">;

export function readViewed(): Viewed[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === "number").slice(0, MAX) : [];
  } catch { return []; }
}

export function rememberViewed(it: Viewed) {
  const row: Viewed = { id: it.id, title: it.title, category: it.category, categoryTitle: it.categoryTitle, mark: it.mark, price: it.price, image: it.image, guarantee: it.guarantee };
  const next = [row, ...readViewed().filter((x) => x.id !== it.id)].slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
}

export function readRecentQueries(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem("hm.search.recent") ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 6) : [];
  } catch { return []; }
}

// Favourites: kept on this device, newest first. A heart on lot cards and
// on the item page toggles them; Профиль → Избранное lists them.
const FAV_KEY = "hm.fav.v1";
const favSubs = new Set<() => void>();
let favCache: Viewed[] | null = null;
export function readFavs(): Viewed[] {
  if (favCache) return favCache;
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) ?? "[]");
    favCache = Array.isArray(v) ? v.filter((x) => x && typeof x.id === "number") : [];
  } catch { favCache = []; }
  return favCache;
}
export function isFav(id: number): boolean { return readFavs().some((x) => x.id === id); }
export function toggleFav(it: Viewed): boolean {
  const on = !isFav(it.id);
  const row: Viewed = { id: it.id, title: it.title, category: it.category, categoryTitle: it.categoryTitle, mark: it.mark, price: it.price, image: it.image, guarantee: it.guarantee };
  favCache = on ? [row, ...readFavs()] : readFavs().filter((x) => x.id !== it.id);
  try { localStorage.setItem(FAV_KEY, JSON.stringify(favCache.slice(0, 100))); } catch { /* private mode */ }
  favSubs.forEach((f) => f());
  return on;
}
export function subscribeFavs(f: () => void) { favSubs.add(f); return () => { favSubs.delete(f); }; }
