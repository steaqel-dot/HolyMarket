import type { ListItem } from "../api";
import { toggleFav, useFavs } from "../fav";
import { money } from "../money";
import { haptic } from "../tg";
import { toast } from "./kit";
import { Thumb } from "./CatTile";

/** Lot row: picture, platform, title, key specs, price and status. */
export function LotCard({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const favs = useFavs();
  const saved = favs.some((x) => x.id === it.id);
  const specs = it.summary.slice(0, 3);
  return (
    <div className="lc" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
      <Thumb image={it.image} slug={it.category} mark={it.mark} className="lc-thumb" />
      <div className="lc-body">
        <span className="lc-kick">{it.categoryTitle ?? "Аккаунт"}<i>№{it.id}</i></span>
        <span className="lc-title">{it.title}</span>
        {specs.length > 0 && (
          <span className="lc-specs">
            {specs.map((s) => <span key={s.label}><em>{s.label}</em> {s.value}</span>)}
          </span>
        )}
        <span className="lc-foot">
          <b className="lc-price">{money(it.price)}</b>
          <span className="lc-status">{it.guarantee ? `Гарантия ${it.guarantee}` : "Выдача сразу"}</span>
        </span>
      </div>
      <button className={`lc-fav ${saved ? "on" : ""}`} aria-label={saved ? "Убрать из избранного" : "В избранное"} aria-pressed={saved}
        onClick={(e) => { e.stopPropagation(); haptic("light"); toast(toggleFav(it) ? "Добавлено в избранное" : "Убрано из избранного"); }}>
        <svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0112 7a4.3 4.3 0 017.5 2.8C19.5 15.4 12 20 12 20z" /></svg>
      </button>
    </div>
  );
}

export function LotSkeletons({ n = 4 }: { n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div className="lc skeleton" key={i} aria-busy="true">
          <span className="thumb lc-thumb sk" />
          <div className="lc-body"><div className="sk line w40" /><div className="sk line w70" /><div className="sk line w20" /></div>
        </div>
      ))}
    </>
  );
}
