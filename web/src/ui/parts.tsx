// Small shared pieces of the design system: icons, avatar, animated money.
import { useEffect, useRef, useState } from "react";
import type { Me } from "../api";
import { money, useMoney } from "../money";

export const ICONS = {
  home: "M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6H9v6H5a1 1 0 01-1-1v-8z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  search: "M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7",
  bag: "M6 7h12l-1 13H7L6 7zm3 0a3 3 0 016 0",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zm-7 8a7 7 0 0114 0",
  shield: "M12 3l8 4v5c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V7l8-4z",
  game: "M7 9h4M9 7v4M15 10h.01M17 12h.01M6 6h12a4 4 0 014 4l-1 6a3 3 0 01-5 1l-2-2h-4l-2 2a3 3 0 01-5-1l-1-6a4 4 0 014-4z",
  clock: "M12 7v5l3 2M12 21a9 9 0 110-18 9 9 0 010 18z",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
  wallet: "M4 7h14a2 2 0 012 2v9a2 2 0 01-2 2H5a1 1 0 01-1-1V7zm0 0V6a2 2 0 012-2h10M16 13h.01",
  plus: "M12 5v14M5 12h14",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  key: "M15 7a3 3 0 11-2.8 4H4v3h3v-2h2",
  compass: "M12 21a9 9 0 110-18 9 9 0 010 18zM15.5 8.5l-2 5-5 2 2-5 5-2z",
  heart: "M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z",
  moon: "M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z",
  coin: "M12 21a9 9 0 110-18 9 9 0 010 18zm0-13v8m-2.5-6h4a1.5 1.5 0 010 3h-3a1.5 1.5 0 000 3h4",
} as const;

export function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;
}

export function Avatar({ me, size }: { me: Me | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const letter = (me?.firstName ?? me?.username ?? "?").trim().charAt(0).toUpperCase() || "?";
  return (
    <span className="avatar" style={size ? { width: size, height: size } : undefined} aria-hidden="true">
      {me?.photoUrl && !broken ? <img src={me.photoUrl} alt="" onError={() => setBroken(true)} /> : letter}
    </span>
  );
}

/** Balance that rolls to its new value instead of jumping. */
export function AnimatedMoney({ value }: { value: number }) {
  useMoney();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value || matchMedia("(prefers-reduced-motion: reduce)").matches) { from.current = value; setShown(value); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700);
      const e = 1 - Math.pow(1 - k, 3);
      setShown(start + (value - start) * e);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value]);
  return <>{money(shown)}</>;
}
