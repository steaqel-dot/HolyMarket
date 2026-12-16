// «Каталог»: every section of the shop — services first, then all platforms.
import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { api } from "../api";
import { useCounts } from "../counts";
import { RENT_SUB, rentMeta, type RentItem, type RentMeta } from "../rent";
import { SMM_PLATFORMS, SMM_TITLE, smmMeta, type SmmPlatform } from "../smm";
import { fragMeta, type FragMeta } from "../stars";
import { haptic } from "../tg";
import { CatTile } from "../ui/CatTile";

export function Hub({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const counts = useCounts();
  const [rent, setRent] = useState<RentMeta | null>(null);
  const [smmOn, setSmmOn] = useState(false);
  const [smmPlats, setSmmPlats] = useState<SmmPlatform[]>(SMM_PLATFORMS);
  const [frag, setFrag] = useState<FragMeta | null>(null);
  useEffect(() => {
    if (!active) return;
    rentMeta().then(setRent).catch(() => {});
    smmMeta().then((m) => {
      setSmmOn(m.enabled || !!nav.me?.isAdmin);
      const live = SMM_PLATFORMS.filter((p) => (m.platforms.find((x) => x.id === p)?.count ?? 0) > 0);
      if (live.length) setSmmPlats(live);
    }).catch(() => {});
    fragMeta().then(setFrag).catch(() => {});
  }, [active, nav.me?.isAdmin]);

  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled || nav.me?.isAdmin) : [];
  const giftsOn = rentCats.some((c) => c.slug === "gifts");
  const [gifts, setGifts] = useState<string[]>([]);
  useEffect(() => {
    if (!active || gifts.length || !giftsOn) return;
    api<{ items: RentItem[] }>("/rent/catalog?category=gifts&sort=price_per_day")
      .then((r) => setGifts([...new Set(r.items.map((i) => i.image).filter(Boolean) as string[])].slice(0, 6)))
      .catch(() => {});
  }, [active, giftsOn, gifts.length]);

  const go = (fn: () => void) => () => { haptic("light"); fn(); };
  const games = cats.filter((c) => (c.group ?? "games") === "games");
  const social = cats.filter((c) => c.group === "social");

  return (
    <div className="hub2">
      <section className="band page-title rise">
        <p className="kicker">{cats.length} платформ · услуги Telegram</p>
        <h1>Каталог</h1>
      </section>

      <div className="band">
        <button className="mast-search" onClick={go(() => nav.push({ name: "search" }))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
          <span>Поиск по всем аккаунтам</span>
          <kbd>Поиск</kbd>
        </button>
      </div>

      <section className="band">
        <div className="sec"><h2>Услуги</h2></div>
        <div className="svc-list">
          {frag?.available && frag.stars.enabled && (
            <button className="svc-row" onClick={go(() => nav.push({ name: "stars", kind: "stars" }))}>
              <span className="svc-ic stars" aria-hidden="true">★</span>
              <span className="svc-t"><b>Telegram Stars</b><span>От {frag.stars.min} звёзд · себе или в подарок</span></span>
              <span className="svc-go" aria-hidden="true">›</span>
            </button>
          )}
          {frag?.available && frag.premium.enabled && frag.premium.periods.length > 0 && (
            <button className="svc-row" onClick={go(() => nav.push({ name: "stars", kind: "premium" }))}>
              <span className="svc-ic premium" aria-hidden="true">P</span>
              <span className="svc-t"><b>Telegram Premium</b><span>На {frag.premium.periods.map((p) => p.months).join(", ")} мес.</span></span>
              <span className="svc-go" aria-hidden="true">›</span>
            </button>
          )}
          <button className="svc-row" disabled={!smmOn} onClick={go(() => nav.push({ name: "smm" }))}>
            <span className="svc-ic smm" aria-hidden="true">↗</span>
            <span className="svc-t"><b>Накрутка</b><span>{smmOn ? smmPlats.slice(0, 5).map((p) => SMM_TITLE[p]).join(", ") : "Скоро"}</span></span>
            <span className="svc-go" aria-hidden="true">›</span>
          </button>
          {rentCats.map((c) => (
            <button key={c.slug} className="svc-row" onClick={go(() => nav.push({ name: "rent", cat: c.slug }))}>
              {c.slug === "gifts" && gifts.length > 0
                ? <span className="svc-ic gifts-ic" aria-hidden="true"><img src={gifts[0]} alt="" loading="lazy" /></span>
                : <span className={`svc-ic rent-${c.slug}`} aria-hidden="true">{c.slug === "numbers" ? "+888" : c.slug === "usernames" ? "@" : "G"}</span>}
              <span className="svc-t"><b>Аренда · {c.title}</b><span>{RENT_SUB[c.slug]}</span></span>
              {c.slug === "gifts" && gifts.length > 1 && (
                <span className="svc-strip" aria-hidden="true">{gifts.slice(1, 4).map((g) => <img key={g} src={g} alt="" loading="lazy" />)}</span>
              )}
              <span className="svc-go" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      </section>

      {[{ id: "games" as const, title: "Игровые аккаунты", list: games }, { id: "social" as const, title: "Соцсети и сервисы", list: social }]
        .filter((g) => g.list.length > 0)
        .map((g) => (
          <section key={g.id} className="band">
            <div className="sec">
              <h2>{g.title}</h2>
              <button className="link" onClick={go(() => nav.push({ name: "accounts", group: g.id }))}>Все {g.list.length}</button>
            </div>
            <div className="tiles2">
              {g.list.map((c, i) => (
                <CatTile key={c.slug} slug={c.slug} title={c.title} count={counts?.[c.slug] ?? null}
                  size={i === 0 ? "wide" : "sq"} onOpen={go(() => nav.push({ name: "catalog", cat: c.slug }))} />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}
