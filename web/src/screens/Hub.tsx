// «Общее»: the shop's sections as big cards — accounts, gift rental, SMM.
import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { catThumb } from "../categoryBg";
import { api } from "../api";
import { rentMeta, type RentItem, type RentMeta } from "../rent";
import { smmMeta } from "../smm";
import { haptic } from "../tg";

export function Hub({ nav, active }: { nav: Nav; active: boolean }) {
  const [rent, setRent] = useState<RentMeta | null>(null);
  const [smmOn, setSmmOn] = useState(false);
  useEffect(() => {
    if (!active) return;
    rentMeta().then(setRent).catch(() => {});
    smmMeta().then((m) => setSmmOn(m.enabled || !!nav.me?.isAdmin)).catch(() => {});
  }, [active, nav.me?.isAdmin]);

  const [gifts, setGifts] = useState<string[]>([]);
  const giftsOn = !!rent?.available && rent.categories.some((c) => c.slug === "gifts" && c.enabled);
  const platforms = nav.meta?.categories?.length;
  const go = (fn: () => void) => () => { haptic("light"); fn(); };
  useEffect(() => {
    if (!active || gifts.length || !(giftsOn || nav.me?.isAdmin)) return;
    api<{ items: RentItem[] }>("/rent/catalog?category=gifts&sort=price_per_day")
      .then((r) => setGifts([...new Set(r.items.map((i) => i.image).filter(Boolean) as string[])].slice(0, 16)))
      .catch(() => {});
  }, [active, giftsOn, nav.me?.isAdmin, gifts.length]);
  const lanes = gifts.length >= 4 ? [gifts.filter((_, i) => i % 2 === 0), gifts.filter((_, i) => i % 2 === 1)] : null;
  const covers = ["steam", "fortnite", "riot"].map(catThumb).filter(Boolean) as string[];

  return (
    <div className="hub">
      <div className="hero band">
        <h1>Общее</h1>
        <p className="muted">Все разделы магазина в одном месте.</p>
      </div>

      <div className="band">
        <button className="search hub-search" onClick={go(() => nav.push({ name: "search" }))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 1 0 4.2 12.6l4.1 4.1 1.4-1.4-4.1-4.1A7 7 0 0 0 11 4Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z" /></svg>
          <span>Поиск аккаунтов</span>
        </button>
      </div>

      <div className="band hub-cards">
        <button className="hub-card acc" onClick={go(() => nav.push({ name: "accounts" }))}>
          <div className="hub-art" aria-hidden="true">
            {covers.map((src, i) => <img key={src} className={`hub-cover c${i}`} src={src} alt="" loading="lazy" />)}
          </div>
          <div className="hub-txt">
            <b>Игровые аккаунты</b>
            <span>{platforms ? `${platforms} платформ` : "Steam, Fortnite, Valorant и другие"} · с гарантией</span>
          </div>
          <span className="hub-go" aria-hidden="true">›</span>
        </button>

        <button className="hub-card gifts" disabled={!giftsOn && !nav.me?.isAdmin} onClick={go(() => nav.push({ name: "rent", cat: "gifts" }))}>
          <div className="hub-art" aria-hidden="true">
            {lanes ? (
              <div className="hub-ribbon">
                {lanes.map((lane, li) => (
                  <div key={li} className={`hub-lane l${li}`}>
                    {[...lane, ...lane, ...lane, ...lane].map((src, i) => <span key={i} className="hub-gift"><img src={src} alt="" loading="lazy" /></span>)}
                  </div>
                ))}
              </div>
            ) : (
              <><span className="hub-float f0">🎁</span><span className="hub-float f1">🧸</span><span className="hub-float f2">💎</span><span className="hub-float f3">🎀</span></>
            )}
          </div>
          <div className="hub-txt">
            <b>Аренда подарков</b>
            <span>{giftsOn || nav.me?.isAdmin ? "Коллекционный подарок в вашем профиле" : "Скоро"}</span>
          </div>
          <span className="hub-go" aria-hidden="true">›</span>
        </button>

        <button className="hub-card smm" disabled={!smmOn} onClick={go(() => nav.push({ name: "smm" }))}>
          <div className="hub-art" aria-hidden="true">
            <span className="hub-float f0">❤️</span><span className="hub-float f1">👁</span><span className="hub-float f2">👥</span><span className="hub-float f3">🔥</span>
          </div>
          <div className="hub-txt">
            <b>Накрутка</b>
            <span>{smmOn ? "Подписчики, просмотры и реакции" : "Скоро"}</span>
          </div>
          <span className="hub-go" aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  );
}
