// «Избранное»: lots saved on this device. Price and availability are checked
// again when a lot opens, so a sold lot simply shows as unavailable there.
import type { Nav } from "../App";
import { useFavs } from "../fav";
import { money } from "../money";
import { haptic } from "../tg";
import { LotCard } from "../ui/LotCard";

export function Favorites({ nav }: { nav: Nav }) {
  const favs = useFavs();
  const sum = favs.reduce((a, x) => a + x.price, 0);
  return (
    <div className="favs">
      <section className="band page-title rise">
        <p className="kicker">{favs.length ? `${favs.length} ${favs.length % 10 === 1 && favs.length % 100 !== 11 ? "лот" : "лотов"} · на ${money(sum)}` : "Сохраняйте лоты, чтобы вернуться к ним"}</p>
        <h1>Избранное</h1>
      </section>
      {favs.length === 0 ? (
        <div className="band">
          <div className="empty2">
            <span className="empty2-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0112 7a4.3 4.3 0 017.5 2.8C19.5 15.4 12 20 12 20z" /></svg></span>
            <b>Здесь пока пусто</b>
            <p className="muted">Нажмите ♥ на карточке лота — он появится в этом списке.</p>
            <button className="btn" onClick={() => { haptic("light"); nav.tab({ name: "hub" }); }}>Открыть каталог</button>
          </div>
        </div>
      ) : (
        <div className="lc-list band">
          {favs.map((it) => <LotCard key={it.id} it={it} onOpen={() => { haptic("light"); nav.push({ name: "item", id: it.id }); }} />)}
        </div>
      )}
    </div>
  );
}
