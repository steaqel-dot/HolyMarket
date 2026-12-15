// Money display. All amounts from the server are USD; the buyer chooses to
// see them in $ or in Gram (TON), converted at the server's TON/USD rate.
import { useSyncExternalStore } from "react";
import { api } from "./api";

export type DisplayCurrency = "usd" | "gram";

const KEY = "hm.currency";
let currency: DisplayCurrency = (() => {
  try { return localStorage.getItem(KEY) === "gram" ? "gram" : "usd"; } catch { return "usd"; }
})();
// Last known rate from the previous launch, so Gram prices show at once.
let tonUsd: number | null = (() => {
  try { const v = Number(localStorage.getItem("hm.tonUsd")); return v > 0 ? v : null; } catch { return null; }
})();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setCurrency(c: DisplayCurrency) {
  currency = c;
  try { localStorage.setItem(KEY, c); } catch { /* private mode */ }
  emit();
}

/** Loads the TON/USD rate now and every 5 minutes. */
export function startRates() {
  const load = () => api<{ tonUsd: number }>("/rates")
    .then((r) => {
      if (r.tonUsd > 0) {
        tonUsd = r.tonUsd;
        try { localStorage.setItem("hm.tonUsd", String(r.tonUsd)); } catch { /* private mode */ }
        emit();
      }
    })
    .catch(() => { /* keep the last rate; $ still works */ });
  load();
  const t = setInterval(load, 5 * 60_000);
  return () => clearInterval(t);
}

let version = 0;
listeners.add(() => { version++; });
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const snapshot = () => version;
/** Re-renders the caller when the display currency or the rate changes. */
export function useMoney(): { currency: DisplayCurrency; tonUsd: number | null } {
  useSyncExternalStore(subscribe, snapshot);
  return { currency, tonUsd };
}

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const gramSmall = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
const gramLarge = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const gramFmt = (v: number) => (Math.abs(v) < 10 ? gramSmall : gramLarge).format(v);

/** Always dollars (admin, accounting). */
export const usd = (n: number) => usdFmt.format(Math.round(n * 100) / 100);

/** Gram amount for a USD value, or null while the rate is unknown. */
export function toGram(n: number): number | null {
  return tonUsd ? n / tonUsd : null;
}

/** USD amount in the buyer's chosen currency. Falls back to $ until the rate loads. */
export function money(n: number): string {
  if (currency === "gram") {
    const g = toGram(n);
    if (g !== null) return `${gramFmt(g)} Gram`;
  }
  return usd(n);
}

/** Unit label for inputs in the chosen currency. */
export function unitLabel(): string {
  return currency === "gram" && tonUsd ? "Gram" : "$";
}

/** A number typed in the chosen currency, back to USD. */
export function inputToUsd(v: number): number {
  return currency === "gram" && tonUsd ? v * tonUsd : v;
}
