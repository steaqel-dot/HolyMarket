// «Избранное»: lots saved with the heart on this device.
import { useSyncExternalStore } from "react";
import type { Nav } from "../App";
import { money } from "../money";
import { readFavs, subscribeFavs } from "../recent";
import { haptic } from "../tg";
import { Mark, Notice } from "../ui/kit";
import { FavButton } from "../ui/FavButton";

export function Favorites({ nav }: { nav: Nav }) {
  const favs = useSyncExternalStore(subscribeFavs, readFavs);
  return (
    <div>
      <div className="hero band"><h1>Избранное</h1><p className="muted">Сохранено на этом устройстве. Цена и наличие проверятся при покупке.</p></div>
      {favs.length === 0
        ? <Notice title="Здесь пока пусто" text="Нажмите на сердечко у лота — он появится в этом списке." action="Перейти в магазин" onAction={() => nav.tab({ name: "home" })} mood="curious" />
        : (
          <div className="list">
            {favs.map((f) => (
              <button key={f.id} className="row" onClick={() => { haptic("light"); nav.push({ name: "item", id: f.id }); }}>
                <Mark mark={f.mark} image={f.image} cat={f.category} size={48} />
                <span className="row-main">
                  <span className="row-title">{f.title}</span>
                  <span className="row-meta"><span className="tag">{f.categoryTitle ?? ""}</span>{f.guarantee && <span className="muted">Гарантия {f.guarantee}</span>}</span>
                </span>
                <span className="row-price">{money(f.price)}<FavButton it={f} className="fav-inline" /></span>
              </button>
            ))}
          </div>
        )}
    </div>
  );
}
