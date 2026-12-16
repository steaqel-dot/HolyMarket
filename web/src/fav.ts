// Favourites: lots the buyer saved, kept on this device. A saved lot keeps the
// card data it was saved with; price and availability are re-checked on open.
import { useSyncExternalStore } from "react";
import type { ListItem } from "./api";

const KEY = "hm.fav.v1";
let list: ListItem[] = [];
try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); list = Array.isArray(v) ? v : []; } catch { list = []; }
const subs = new Set<() => void>();

function put(next: ListItem[]) {
  list = next.slice(0, 200);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private mode */ }
  subs.forEach((f) => f());
}

export function isFav(id: number): boolean { return list.some((x) => x.id === id); }

/** Adds or removes; returns true when the lot is now saved. */
export function toggleFav(it: ListItem): boolean {
  if (isFav(it.id)) { put(list.filter((x) => x.id !== it.id)); return false; }
  const { id, title, category, categoryTitle, mark, price, publishedAt, views, guarantee, email, summary, image } = it;
  put([{ id, title, category, categoryTitle, mark, price, publishedAt, views, guarantee, email, summary, image }, ...list]);
  return true;
}

export function removeFav(id: number) { put(list.filter((x) => x.id !== id)); }

export function useFavs(): ListItem[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => list);
}
