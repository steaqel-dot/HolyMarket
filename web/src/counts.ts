// Lot counters per category in one request (the server keeps them warm).
import { useEffect, useState } from "react";
import { api } from "./api";

let countsP: Promise<Record<string, number>> | null = null;
let last: Record<string, number> | null = null;

export function loadCounts(): Promise<Record<string, number>> {
  countsP ??= api<{ counts: Record<string, number> }>("/accounts/counts")
    .then((r) => (last = r.counts ?? {}))
    .catch(() => { countsP = null; return last ?? {}; });
  return countsP;
}

export function useCounts(): Record<string, number> | null {
  const [c, setC] = useState<Record<string, number> | null>(last);
  useEffect(() => { let live = true; loadCounts().then((m) => live && setC(m)); return () => { live = false; }; }, []);
  return c;
}

export const lotsWord = (n: number) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "лот" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "лота" : "лотов";
};
export const fmtN = (n: number) => n.toLocaleString("ru-RU");
