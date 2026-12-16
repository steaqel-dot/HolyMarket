// Home: masthead with search, the shop's directions, platforms, live lots.
import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { fmtN, useCounts } from "../counts";
import { media } from "../media";
import { rentMeta, type RentMeta } from "../rent";
import { smmMeta } from "../smm";
import { fragMeta, type FragMeta } from "../stars";
import { haptic } from "../tg";
import { CatTile, type TileSize } from "../ui/CatTile";
import { LotCard, LotSkeletons } from "../ui/LotCard";

const LAYOUT: TileSize[] = ["hero", "sq", "sq", "wide", "sq", "sq"];

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const counts = useCounts();
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;
  // Platforms by size of the assortment, the biggest first.
  const ranked = [...cats].sort((a, b) => (counts?.[b.slug] ?? 0) - (counts?.[a.slug] ?? 0));
  const shown = ranked.slice(0, LAYOUT.length);
  const first = cats[0];

  const [rent, setRent] = useState<RentMeta | null>(null);
  const [smmOn, setSmmOn] = useState(false);
  const [frag, setFrag] = useState<FragMeta | null>(null);
  useEffect(() => {
    if (!active) return;
    rentMeta().then(setRent).catch(() => {});
    smmMeta().then((m) => setSmmOn(m.enabled || !!nav.me?.isAdmin)).catch(() => {});
    fragMeta().then(setFrag).catch(() => {});
  }, [active, nav.me?.isAdmin]);
  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled) : [];
  const starsOn = !!frag?.available && (frag.stars.enabled || (frag.premium.enabled && frag.premium.periods.length > 0));

  // Popular now: the most viewed fresh lots of the first platform.
  const [popular, setPopular] = useState<ListItem[] | null>(null);
  const [popErr, setPopErr] = useState<string | null>(null);
  useEffect(() => {
    if (!first || popular) return;
    api<{ items: ListItem[] }>(`/accounts/search?category=${first.slug}&sort=newest&page=1`)
      .then((r) => setPopular([...r.items].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)).slice(0, 6)))
      .catch((e) => setPopErr(e.message));
  }, [first, popular]);

  const go = (fn: () => void) => () => { haptic("light"); fn(); };
  const openCat = (slug: string) => go(() => nav.push({ name: "catalog", cat: slug }));
  const games = cats.filter((c) => (c.group ?? "games") === "games").length;
  const social = cats.filter((c) => c.group === "social").length;
  let n = 1;
  const num = () => String(++n).padStart(2, "0");

  return (
    <div className="home2">
      <section className="mast band rise">
        <p className="kicker">Маркетплейс цифровых товаров</p>
        <h1 className="mast-title">Аккаунты, звёзды и&nbsp;сервисы — <em>в&nbsp;одном месте</em></h1>
        <button className="mast-search" onClick={go(() => nav.push({ name: "search" }))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
          <span>Игра, ранг, скин, ник…</span>
          <kbd>Поиск</kbd>
        </button>
        <dl className="mast-stats">
          <div><dt>Лотов</dt><dd>{total != null ? fmtN(total) : "—"}</dd></div>
          <div><dt>Платформ</dt><dd>{cats.length || "—"}</dd></div>
          <div><dt>Выдача</dt><dd>сразу</dd></div>
        </dl>
      </section>

      <section className="band">
        <div className="sec"><h2>Направления</h2></div>
        <div className="dirs">
          <button className="dir dir-acc" onClick={go(() => nav.push({ name: "accounts" }))}>
            {media("hub.accounts") && <img className="dir-img" src={media("hub.accounts")!} alt="" decoding="async" />}
            <span className="dir-n">01</span>
            <span className="dir-t"><b>Аккаунты</b><span>{games} игровых · {social} соцсетей</span></span>
            {total != null && <span className="dir-big">{fmtN(total)}<small>лотов в наличии</small></span>}
          </button>
          {starsOn && (
            <button className="dir dir-stars" onClick={go(() => nav.push({ name: "stars", kind: frag!.stars.enabled ? "stars" : "premium" }))}>
              <span className="dir-n">{num()}</span>
              <span className="dir-t"><b>{frag!.stars.enabled && frag!.premium.enabled ? "Stars и Premium" : frag!.stars.enabled ? "Telegram Stars" : "Telegram Premium"}</b><span>На любой @username</span></span>
            </button>
          )}
          {smmOn && (
            <button className="dir dir-smm" onClick={go(() => nav.push({ name: "smm" }))}>
              {media("hub.smm") && <img className="dir-img" src={media("hub.smm")!} alt="" decoding="async" />}
              <span className="dir-n">{num()}</span>
              <span className="dir-t"><b>Накрутка</b><span>Подписчики, просмотры, реакции</span></span>
            </button>
          )}
          {rentCats.length > 0 && (
            <button className="dir dir-rent" onClick={go(() => nav.push({ name: "rent", cat: rentCats[0].slug }))}>
              {media("hub.gifts") && <img className="dir-img" src={media("hub.gifts")!} alt="" decoding="async" />}
              <span className="dir-n">{num()}</span>
              <span className="dir-t"><b>Аренда в Telegram</b><span>{rentCats.map((c) => c.title).join(" · ")}</span></span>
            </button>
          )}
        </div>
      </section>

      {shown.length > 0 && (
        <section className="band">
          <div className="sec">
            <h2>Платформы</h2>
            <button className="link" onClick={go(() => nav.tab({ name: "hub" }))}>Все {cats.length}</button>
          </div>
          <div className="tiles2">
            {shown.map((c, i) => (
              <CatTile key={c.slug} slug={c.slug} title={c.title} count={counts?.[c.slug] ?? null} size={LAYOUT[i]} index={i} onOpen={openCat(c.slug)} />
            ))}
          </div>
        </section>
      )}

      {first && (
        <section className="band">
          <div className="sec">
            <h2>Популярное сейчас</h2>
            <button className="link" onClick={openCat(first.slug)}>{first.title}</button>
          </div>
          <div className="lc-list">
            {popErr ? <p className="small muted">{popErr}</p>
              : !popular ? <LotSkeletons n={3} />
              : popular.length === 0 ? <p className="small muted">Пока нет предложений.</p>
              : popular.map((it) => <LotCard key={it.id} it={it} onOpen={go(() => nav.push({ name: "item", id: it.id }))} />)}
          </div>
        </section>
      )}

      <section className="band">
        <div className="promise">
          <div><b>Проверка</b><span>Цена и наличие сверяются перед оплатой</span></div>
          <div><b>Сразу</b><span>Данные для входа — после оплаты</span></div>
          <div><b>Возврат</b><span>Если покупка не прошла — деньги на баланс</span></div>
        </div>
      </section>
    </div>
  );
}
