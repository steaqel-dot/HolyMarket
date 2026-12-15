// Owner-uploaded pictures, managed in the admin («Картинки»), served from
// the store's Storage. The map slot → URL is cached in the browser so pictures
// show instantly on the next launch, then refreshed from the server.
import { useSyncExternalStore } from "react";
import { api } from "./api";

const KEY = "hm.media.v1";
let map: Record<string, string> = {};
try { map = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}; } catch { map = {}; }
const subs = new Set<() => void>();
let version = 0;

function set(next: Record<string, string>) {
  map = next;
  version++;
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* private mode */ }
  subs.forEach((f) => f());
}

let loading: Promise<void> | null = null;
export function refreshMedia(): Promise<void> {
  loading ??= api<{ media: Record<string, string> }>("/media")
    .then((r) => set(r.media ?? {}))
    .catch(() => {})
    .finally(() => { loading = null; });
  return loading;
}

export function setMediaSlot(slot: string, url: string | null) {
  const next = { ...map };
  if (url) next[slot] = url; else delete next[slot];
  set(next);
}

/** Current URL for a slot, or null. Not a hook: re-render via useMediaVersion. */
export function media(slot: string | null | undefined): string | null {
  return slot ? map[slot] ?? null : null;
}

/** Re-renders the caller whenever pictures change. */
export function useMediaVersion(): number {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
}
