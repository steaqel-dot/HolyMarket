import { useSyncExternalStore } from "react";
import { isFav, readFavs, subscribeFavs, toggleFav, type Viewed } from "../recent";
import { haptic } from "../tg";

/** Heart that saves a lot to «Избранное» on this device. */
export function FavButton({ it, className }: { it: Viewed; className?: string }) {
  useSyncExternalStore(subscribeFavs, readFavs);
  const on = isFav(it.id);
  return (
    <span role="button" tabIndex={0} className={`fav ${on ? "on" : ""} ${className ?? ""}`} aria-pressed={on}
      aria-label={on ? "Убрать из избранного" : "В избранное"}
      onClick={(e) => { e.stopPropagation(); haptic(on ? "light" : "success"); toggleFav(it); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); toggleFav(it); } }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" /></svg>
    </span>
  );
}
