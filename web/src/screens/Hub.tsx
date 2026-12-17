// «Общее»: the shop's sections as big cards — accounts, gift rental, SMM, Stars/Premium.
import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { catThumb } from "../categoryBg";
import { media } from "../media";
import { api } from "../api";
import { rentMeta, type RentItem, type RentMeta } from "../rent";
import { SMM_COLOR, SMM_GLYPH, SMM_PLATFORMS, SMM_TITLE, smmMeta, type SmmPlatform } from "../smm";
import { haptic } from "../tg";
import { fragMeta, type FragMeta } from "../stars";
import { PremiumIcon, StarIcon } from "./Stars";

export function Hub({ nav, active }: { nav: Nav; active: boolean }) {
  const [rent, setRent] = useState<RentMeta | null>(null);
  const [smmOn, setSmmOn] = useState(false);
  const [smmPlats, setSmmPlats] = useState<SmmPlatform[]>(SMM_PLATFORMS);
  useEffect(() => {
    if (!active) return;
    rentMeta().then(setRent).catch(() => {});
    smmMeta().then((m) => {
      setSmmOn(m.enabled || !!nav.me?.isAdmin);
      const live = SMM_PLATFORMS.filter((p) => (m.platforms.find((x) => x.id === p)?.count ?? 0) > 0);
      if (live.length >= 6) setSmmPlats(live);
    }).catch(() => {});
  }, [active, nav.me?.isAdmin]);

  const [frag, setFrag] = useState<FragMeta | null>(null);
  useEffect(() => { if (active) fragMeta().then(setFrag).catch(() => {}); }, [active]);
  const fragKind = frag?.stars.enabled ? "stars" : "premium";

  const [gifts, setGifts] = useState<string[]>([]);
  const giftsOn = !!rent?.available && rent.categories.some((c) => c.slug === "gifts" && c.enabled);
  const go = (fn: () => void) => () => { haptic("light"); fn(); };
  useEffect(() => {
    if (!active || gifts.length || !(giftsOn || nav.me?.isAdmin)) return;
    api<{ items: RentItem[] }>("/rent/catalog?category=gifts&sort=price_per_day")
      .then((r) => setGifts([...new Set(r.items.map((i) => i.image).filter(Boolean) as string[])].slice(0, 16)))
      .catch(() => {});
  }, [active, giftsOn, nav.me?.isAdmin, gifts.length]);
  // Five tilted lanes of the gifts on offer, each starting from a different one.
  const lanes = gifts.length >= 4
    ? Array.from({ length: 5 }, (_, li) => { const k = (li * 3) % gifts.length; const l = [...gifts.slice(k), ...gifts.slice(0, k)]; return li % 2 ? l.reverse() : l; })
    : null;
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

      <div className={`band hub-cards ${frag?.available ? "with-stars" : "no-stars"}`}>
        <button className={`hub-card acc${media("hub.accounts") ? " has-img" : ""}`} onClick={go(() => nav.push({ name: "accounts" }))}>
          <div className="hub-art" aria-hidden="true">
            {media("hub.accounts") ? <img className="hub-img" src={media("hub.accounts")!} alt="" decoding="async" /> : (covers.length ? covers.map((src, i) => <img key={src} className={`hub-cover c${i}`} src={src} alt="" loading="lazy" />) : <span className="hub-glyphs">{["🎮", "🕹", "👾", "🏆", "⚔"].map((g, i) => <i key={i} className={`g${i}`}>{g}</i>)}</span>)}
          </div>
          <div className="hub-txt">
            <b>Аккаунты</b>
            <span>Игровые и соцсети · с гарантией</span>
          </div>
          <span className="hub-go" aria-hidden="true">›</span>
        </button>

        <button className={`hub-card gifts${lanes ? " has-lanes" : ""}`} disabled={!giftsOn && !nav.me?.isAdmin} onClick={go(() => nav.push({ name: "rent", cat: "gifts" }))}>
          <div className="hub-art" aria-hidden="true">
            {media("hub.gifts") ? <img className="hub-img" src={media("hub.gifts")!} alt="" decoding="async" /> : lanes ? (
              <div className="cv hub-gwall-wrap">
                <div className="cv-wall hub-gwall">
                  {lanes.map((lane, li) => (
                    <div key={li} className="cv-row">
                      <div className={`cv-track${li % 2 ? " rev" : ""}`} style={{ animationDuration: `${[46, 58, 40, 64, 52][li]}s` }}>
                        {[...lane, ...lane, ...lane].map((src, i) => <span key={i} className="cv-cell hub-gift"><img src={src} alt="" loading="lazy" /></span>)}
                      </div>
                    </div>
                  ))}
                </div>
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

        {frag?.available && (
          <button className="hub-card stars" onClick={go(() => nav.push({ name: "stars", kind: fragKind }))}>
            <div className="hub-art hub-stars" aria-hidden="true">
              <i className="s1"><StarIcon /></i><i className="s2"><StarIcon /></i><i className="s3"><PremiumIcon /></i>
            </div>
            <div className="hub-txt">
              <b>{frag.stars.enabled && frag.premium.enabled ? "Stars и Premium" : frag.stars.enabled ? "Telegram Stars" : "Telegram Premium"}</b>
              <span>Себе или в подарок по @username</span>
            </div>
            <span className="hub-go" aria-hidden="true">›</span>
          </button>
        )}

        <button className={`hub-card smm has-lanes${media("hub.smm") ? " has-img" : ""}`} disabled={!smmOn} onClick={go(() => nav.push({ name: "smm" }))}>
          <div className="hub-art" aria-hidden="true">
            {media("hub.smm") ? <img className="hub-img" src={media("hub.smm")!} alt="" decoding="async" /> : (
            <div className="cv hub-gwall-wrap"><div className="cv-wall hub-gwall">{smmLanes(smmPlats).map((lane, li) => (
              <div key={li} className="cv-row"><div className={`cv-track${li % 2 ? " rev" : ""}`} style={{ animationDuration: `${[44, 56, 38, 62, 50][li]}s` }}>
                {[...lane, ...lane, ...lane].map((p, i) => (
                  <span key={i} className="hub-soc" style={{ background: `linear-gradient(135deg, ${SMM_COLOR[p][0]}, ${SMM_COLOR[p][1]})` }}>
                    <i aria-hidden="true">{SMM_GLYPH[p]}</i><b>{SMM_TITLE[p]}</b>
                  </span>
                ))}
              </div></div>))}</div></div>
            )}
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

/** Five lanes of network tiles, each starting at a different network. */
function smmLanes(list: SmmPlatform[]): SmmPlatform[][] {
  return Array.from({ length: 5 }, (_, li) => {
    const k = (li * 4) % list.length;
    const l = [...list.slice(k), ...list.slice(0, k)];
    return li % 2 ? l.reverse() : l;
  });
}
