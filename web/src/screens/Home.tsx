import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Mark } from "../ui/kit";
import { RENT_MARK, RENT_SUB, rentMeta, type RentMeta } from "../rent";
import { Icon, ICONS } from "../ui/parts";

const RENT_TITLE: Record<string, string> = { numbers: "Анонимные номера", usernames: "Юзернеймы", gifts: "Подарки" };

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const first = cats[0];
  const [fresh, setFresh] = useState<ListItem[] | null>(null);
  const [freshErr, setFreshErr] = useState<string | null>(null);
  const [minPrice, setMinPrice] = useState<number | null>(null);

  useEffect(() => {
    if (!first) return;
    setFresh(null); setFreshErr(null); setMinPrice(null);
    api<{ items: ListItem[] }>(`/accounts/search?category=${first.slug}&sort=newest&page=1`)
      .then((r) => setFresh(r.items))
      .catch((e) => setFreshErr(e.message));
    api<{ items: ListItem[] }>(`/accounts/search?category=${first.slug}&sort=cheap&page=1`)
      .then((r) => setMinPrice(r.items[0]?.price ?? null))
      .catch(() => {});
  }, [first?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const [rent, setRent] = useState<RentMeta | null>(null);
  useEffect(() => { if (active) rentMeta().then(setRent).catch(() => {}); }, [active]);
  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled) : [];

  // Hit of the week: the most viewed lot among the fresh ones.
  const byViews = fresh ? [...fresh].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)) : null;
  const hit = byViews?.[0] ?? null;
  const popular = byViews ? byViews.slice(hit ? 1 : 0, 11) : null;

  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const openItem = (id: number) => { haptic("light"); nav.push({ name: "item", id }); };

  return (
    <div className="home">
      <div className="band rise">
        {!first || (!fresh && !freshErr) ? <div className="hit sk" aria-busy="true" />
          : (
            <div className="hit" role="button" tabIndex={0} style={{ background: gradientOf(first.slug, first.mark) }}
              onClick={() => open(first.slug)} onKeyDown={(e) => e.key === "Enter" && open(first.slug)}>
              {hit?.image && <img className="hit-img" src={hit.image} alt="" />}
              <span className="hit-art" aria-hidden="true">{first.mark}</span>
              <div className="hit-kicker">ХИТ НЕДЕЛИ · {first.title.toUpperCase()}</div>
              <div className="hit-title">{`${first.title}-аккаунты\n${minPrice != null ? `от ${money(minPrice)}` : "с гарантией"}`}</div>
              {hit && (
                <button className="hit-strip" onClick={(e) => { e.stopPropagation(); openItem(hit.id); }}>
                  <Mark mark={hit.mark} size={42} />
                  <span className="t"><b>{hit.title}</b><span>{hit.guarantee ? `Гарантия ${hit.guarantee}` : "Выдача сразу"}</span></span>
                  <span className="price-pill">{money(hit.price)}</span>
                </button>
              )}
            </div>
          )}
      </div>

      {cats.length > 0 && (
        <div className="chips scroll band">
          {cats.map((c) => <button key={c.slug} className="chip" onClick={() => open(c.slug)}>{c.title}</button>)}
        </div>
      )}

      {first && (
        <>
          <div className="shelf-head band">
            <h2>Популярное</h2>
            <button className="link" onClick={() => open(first.slug)}>Все</button>
          </div>
          <div className="posters scroll band">
            {freshErr ? <p className="small muted">{freshErr}</p>
              : !popular ? Array.from({ length: 3 }, (_, i) => <div key={i} className="poster"><div className="poster-cover sk" /></div>)
              : popular.length === 0 ? <p className="small muted">Пока нет предложений.</p>
              : popular.map((it) => <Poster key={it.id} it={it} onOpen={() => openItem(it.id)} />)}
          </div>
        </>
      )}

      <div className="shelf-head band"><h2>{rentCats.length ? "Аренда в Telegram" : "Сервисы"}</h2></div>
      <div className="band">
        <div className="glist glass">
          {first && (
            <button className="glist-row" onClick={() => open(first.slug)}>
              <span className="glist-ic accounts"><Icon d={ICONS.game} /></span>
              <span className="glist-t"><b>Игровые аккаунты</b><span>{cats.length} платформ · гарантия</span></span>
              <span className="open-pill">ОТКРЫТЬ</span>
            </button>
          )}
          {rentCats.map((c) => (
            <button key={c.slug} className="glist-row" onClick={() => { haptic("light"); nav.push({ name: "rent", cat: c.slug }); }}>
              <span className={`glist-ic ${c.slug}`}>{RENT_MARK[c.slug]}</span>
              <span className="glist-t"><b>{RENT_TITLE[c.slug] ?? c.title}</b><span>{RENT_SUB[c.slug]}</span></span>
              <span className="open-pill">ОТКРЫТЬ</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Poster({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const sub = it.summary.slice(0, 2).map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ");
  return (
    <button className="poster" onClick={onOpen}>
      <div className="poster-cover" style={{ background: gradientOf(it.category, it.mark) }}>
        {it.image && !broken ? <img src={it.image} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span className="lot-mark">{it.mark}</span>}
        <span className="poster-price">{money(it.price)}</span>
      </div>
      <b>{it.title}</b>
      {sub && <span className="sub">{sub}</span>}
    </button>
  );
}
