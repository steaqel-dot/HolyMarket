import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Mark } from "../ui/kit";
import { lotBg } from "../categoryBg";
import { RENT_MARK, RENT_SUB, rentMeta, type RentMeta } from "../rent";
import { smmMeta } from "../smm";
import { fragMeta, type FragMeta } from "../stars";
import { PremiumIcon, StarIcon } from "./Stars";
import { Icon, ICONS } from "../ui/parts";
import { HitArt } from "../ui/HitArt";
import { Holi } from "../ui/HoliLazy";
import { categoryBg } from "../categoryBg";
import { useMediaVersion } from "../media";
import { readRecentQueries, readViewed, type Viewed } from "../recent";
import type { Emotion } from "../holi/types";

const HIT_PLATFORMS = 6;
const HIT_EVERY = 6000;
type HitData = { items: ListItem[] | null; min: number | null; err: string | null };
const EMPTY: HitData = { items: null, min: null, err: null };

const RENT_TITLE: Record<string, string> = { numbers: "Анонимные номера", usernames: "Юзернеймы", gifts: "Подарки" };

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const first = cats[0];
  const hitCats = cats.slice(0, HIT_PLATFORMS);
  const [data, setData] = useState<Record<string, HitData>>({});
  const asked = useRef(new Set<string>());
  const load = (slug: string) => {
    if (asked.current.has(slug)) return;
    asked.current.add(slug);
    const put = (p: Partial<HitData>) => setData((d) => ({ ...d, [slug]: { ...(d[slug] ?? EMPTY), ...p } }));
    api<{ items: ListItem[] }>(`/accounts/search?category=${slug}&sort=newest&page=1`)
      .then((r) => put({ items: r.items }))
      .catch((e) => { put({ err: e.message }); asked.current.delete(slug); });
    api<{ items: ListItem[] }>(`/accounts/search?category=${slug}&sort=cheap&page=1`)
      .then((r) => put({ min: r.items[0]?.price ?? null }))
      .catch(() => {});
  };

  // The hit card turns through the first platforms on its own; a swipe or a
  // tap pauses that for a while. Data for a platform loads just before it shows.
  const [idx, setIdx] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const touched = useRef(0);
  const go = (n: number) => {
    if (!hitCats.length) return;
    setPrev(idx); setIdx((n + hitCats.length) % hitCats.length);
  };
  useEffect(() => {
    const cur = hitCats[idx], next = hitCats[(idx + 1) % Math.max(hitCats.length, 1)];
    if (cur) load(cur.slug);
    if (next) load(next.slug);
  }, [idx, hitCats.map((c) => c.slug).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active || hitCats.length < 2) return;
    const t = setInterval(() => {
      if (document.hidden || Date.now() - touched.current < 9000) return;
      setIdx((i) => { setPrev(i); return (i + 1) % hitCats.length; });
    }, HIT_EVERY);
    return () => clearInterval(t);
  }, [active, hitCats.length]);

  useEffect(() => {
    if (prev == null) return;
    const t = setTimeout(() => setPrev(null), 800);
    return () => clearTimeout(t);
  }, [prev, idx]);

  const cur = hitCats[idx];
  const curData = cur ? data[cur.slug] : undefined;
  const curItems = cur && curData?.items ? curData.items.filter((it) => it.category === cur.slug) : null;
  const hit = curItems?.length ? [...curItems].sort((a, b) => (b.views ?? 0) - (a.views ?? 0))[0] : null;

  // "Popular" stays on the first platform.
  const firstItems = first ? data[first.slug]?.items ?? null : null;
  const freshErr = first ? data[first.slug]?.err ?? null : null;
  const byViews = firstItems ? [...firstItems].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)) : null;
  const popular = byViews ? byViews.slice(0, 10) : null;

  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);

  const [rent, setRent] = useState<RentMeta | null>(null);
  useEffect(() => { if (active) rentMeta().then(setRent).catch(() => {}); }, [active]);
  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled) : [];
  const [smmOn, setSmmOn] = useState(false);
  useEffect(() => { if (active) smmMeta().then((m) => setSmmOn(m.enabled || !!nav.me?.isAdmin)).catch(() => {}); }, [active, nav.me?.isAdmin]);

  const [frag, setFrag] = useState<FragMeta | null>(null);
  useEffect(() => { if (active) fragMeta().then(setFrag).catch(() => {}); }, [active]);

  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const openItem = (id: number) => { haptic("light"); nav.push({ name: "item", id }); };
  useMediaVersion();

  // Personal bits, read from this device whenever the home page comes back.
  const [viewed, setViewed] = useState<Viewed[]>(readViewed);
  const [queries, setQueries] = useState<string[]>(readRecentQueries);
  useEffect(() => { if (active) { setViewed(readViewed()); setQueries(readRecentQueries()); } }, [active]);

  const hour = new Date().getHours();
  const name = nav.me?.firstName?.trim().split(/\s+/)[0];
  const hello = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const mood: Emotion = hour < 6 ? "sleepy" : hour < 11 ? "neutral" : "curious";
  const big = cats.slice(0, 3);
  const rest = cats.slice(3);
  let n = 0;
  const no = () => String(++n).padStart(2, "0");

  return (
    <div className="home">
      <header className="mast band rise">
        <p className="kicker">{new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}</p>
        <div className="mast-row">
          <h1 className="display">{hello}{name ? `, ${name}` : ""}.<br /><em>Что ищем сегодня?</em></h1>
          <Holi size={86} emotion={mood} greet={hour < 6 ? "yawn" : "hello"} look="pointer" className="mast-holi" />
        </div>
      </header>

      <div className="band">
        <SearchLauncher cats={cats.map((c) => c.title)} onOpen={() => { haptic("light"); nav.push({ name: "search" }); }} />
        {queries.length > 0 && first && (
          <div className="recent-q scroll">
            <span className="kicker">Вы искали</span>
            {queries.map((q) => <button key={q} className="chip" onClick={() => { haptic("light"); nav.push({ name: "catalog", cat: first.slug, q }); }}>{q}</button>)}
          </div>
        )}
      </div>

      <div className="band rise">
        {!cur ? <div className="hit sk" aria-busy="true" />
          : (
            <div className="hit live" role="button" tabIndex={0}
              onPointerDown={(e) => { swipe.current = e.clientX; swiped.current = false; touched.current = Date.now(); }}
              onPointerUp={(e) => {
                const dx = swipe.current == null ? 0 : e.clientX - swipe.current;
                swipe.current = null;
                if (Math.abs(dx) > 40) { swiped.current = true; haptic("select"); go(idx + (dx < 0 ? 1 : -1)); }
              }}
              onClick={() => { if (!swiped.current) open(cur.slug); }}
              onKeyDown={(e) => e.key === "Enter" && open(cur.slug)}>
              {prev != null && hitCats[prev] && prev !== idx && (
                <div className="hit-layer out" key={`p${prev}`}><HitArt slug={hitCats[prev].slug} mark={hitCats[prev].mark} items={data[hitCats[prev].slug]?.items ?? null} /></div>
              )}
              <div className="hit-layer in" key={`c${idx}`}>
                <HitArt slug={cur.slug} mark={cur.mark} items={curData?.items ?? null} />
              </div>
              <div className="hit-copy" key={`t${idx}`}>
                <div className="hit-kicker"><span>Хит недели</span><span>{String(idx + 1).padStart(2, "0")} / {String(hitCats.length).padStart(2, "0")}</span></div>
                <div className="hit-title">{`Аккаунты ${cur.title}`}</div>
                <div className="hit-sub">{curData?.min != null ? <>от <b>{money(curData.min)}</b> · с гарантией</> : "С гарантией и мгновенной выдачей"}</div>
              </div>
              {hitCats.length > 1 && (
                <div className="hit-dots" aria-hidden="true">{hitCats.map((c, i) => <i key={c.slug} className={i === idx ? "on" : ""} />)}</div>
              )}
              {hit ? (
                <button className="hit-strip" key={`s${idx}`} onClick={(e) => { e.stopPropagation(); if (!swiped.current) openItem(hit.id); }}>
                  <Mark mark={hit.mark} image={hit.image} cat={hit.category} size={42} />
                  <span className="t"><b>{hit.title}</b><span>{hit.guarantee ? `Гарантия ${hit.guarantee}` : "Выдача сразу"}</span></span>
                  <span className="price-pill">{money(hit.price)}</span>
                </button>
              ) : !curData?.err && !(curData?.items && curData.items.length === 0) && <div className="hit-strip sk-strip" aria-busy="true" />}
            </div>
          )}
      </div>

      {cats.length > 0 && (
        <section className="sect band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>Платформы</h2><button className="link" onClick={() => { haptic("light"); nav.push({ name: "accounts" }); }}>Все {cats.length}</button></div>
          <div className="cat-mosaic">
            {big.map((c, i) => <CatTile key={c.slug} slug={c.slug} title={c.title} mark={c.mark} min={data[c.slug]?.min ?? null} big={i === 0} onOpen={() => open(c.slug)} />)}
          </div>
          {rest.length > 0 && (
            <ol className="cat-index">
              {rest.map((c, i) => (
                <li key={c.slug}>
                  <button onClick={() => open(c.slug)}>
                    <span className="ci-no">{String(i + 4).padStart(2, "0")}</span>
                    <span className="ci-mark"><Mark mark={c.mark} cat={c.slug} size={34} /></span>
                    <b>{c.title}</b>
                    <span className="ci-tag">{c.group === "social" ? "соцсеть" : "игры"}</span>
                    <span className="ci-go" aria-hidden="true">→</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {first && (
        <section className="sect">
          <div className="sect-head band"><span className="idx">{no()}</span><h2>Популярное в {first.title}</h2><button className="link" onClick={() => open(first.slug)}>Все</button></div>
          <div className="posters scroll band">
            {freshErr ? <p className="small muted">{freshErr}</p>
              : !popular ? Array.from({ length: 3 }, (_, i) => <div key={i} className="poster"><div className="poster-cover sk" /></div>)
              : popular.length === 0 ? <p className="small muted">Пока нет предложений.</p>
              : popular.map((it, i) => <Poster key={it.id} it={it} rank={i + 1} onOpen={() => openItem(it.id)} />)}
          </div>
        </section>
      )}

      <section className="slab">
        <div className="band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>{rentCats.length ? "Сервисы и аренда" : "Сервисы"}</h2></div>
          <p className="slab-lead">Всё, что нужно для Telegram и игр, — в одном балансе.</p>
          <div className="svc-list">
            {first && (
              <button className="svc-row" onClick={() => { haptic("light"); nav.push({ name: "accounts" }); }}>
                <span className="svc-ic accounts"><Icon d={ICONS.game} /></span>
                <span className="svc-t"><b>Аккаунты</b><span>{cats.length} платформ · гарантия</span></span>
                <span className="svc-go" aria-hidden="true">→</span>
              </button>
            )}
            {rentCats.map((c) => (
              <button key={c.slug} className="svc-row" onClick={() => { haptic("light"); nav.push({ name: "rent", cat: c.slug }); }}>
                <span className={`svc-ic ${c.slug}`}>{RENT_MARK[c.slug]}</span>
                <span className="svc-t"><b>{RENT_TITLE[c.slug] ?? c.title}</b><span>{RENT_SUB[c.slug]}</span></span>
                <span className="svc-go" aria-hidden="true">→</span>
              </button>
            ))}
            {frag?.available && frag.stars.enabled && (
              <button className="svc-row" onClick={() => { haptic("light"); nav.push({ name: "stars", kind: "stars" }); }}>
                <span className="svc-ic stars" aria-hidden="true"><StarIcon /></span>
                <span className="svc-t"><b>Telegram Stars</b><span>От {frag.stars.min} звёзд · на любой аккаунт</span></span>
                <span className="svc-go" aria-hidden="true">→</span>
              </button>
            )}
            {frag?.available && frag.premium.enabled && frag.premium.periods.length > 0 && (
              <button className="svc-row" onClick={() => { haptic("light"); nav.push({ name: "stars", kind: "premium" }); }}>
                <span className="svc-ic premium" aria-hidden="true"><PremiumIcon /></span>
                <span className="svc-t"><b>Telegram Premium</b><span>Подарок на {frag.premium.periods.map((p) => p.months).join(", ")} мес.</span></span>
                <span className="svc-go" aria-hidden="true">→</span>
              </button>
            )}
            {smmOn && (
              <button className="svc-row" onClick={() => { haptic("light"); nav.push({ name: "smm" }); }}>
                <span className="svc-ic smm" aria-hidden="true"><Icon d={ICONS.trend} /></span>
                <span className="svc-t"><b>Накрутка</b><span>Подписчики, просмотры и лайки</span></span>
                <span className="svc-go" aria-hidden="true">→</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {viewed.length > 0 && (
        <section className="sect">
          <div className="sect-head band"><span className="idx">{no()}</span><h2>Вы смотрели</h2></div>
          <div className="viewed scroll band">
            {viewed.map((v) => (
              <button key={v.id} className="vw" onClick={() => openItem(v.id)}>
                <Mark mark={v.mark} image={v.image} cat={v.category} size={46} />
                <span className="vw-t"><b>{v.title}</b><span>{money(v.price)}</span></span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="sect band">
        <div className="sect-head"><span className="idx">{no()}</span><h2>Почему здесь</h2></div>
        <dl className="pledge">
          <div><dt>0 мин</dt><dd>Данные для входа приходят сразу после оплаты</dd></div>
          <div><dt>Гарантия</dt><dd>Проверяем лот перед списанием, иначе — возврат на баланс</dd></div>
          <div><dt>TON · USD₮</dt><dd>Пополнение через TON Connect без комиссий магазина</dd></div>
        </dl>
        <button className="topup-card" onClick={() => { haptic("light"); nav.push({ name: "topup" }); }}>
          <span className="tc-t">
            <span className="kicker">Баланс</span>
            <b>Пополните заранее — покупка займёт один тап</b>
          </span>
          <Holi size={64} emotion="happy" interactive={false} className="tc-holi" />
        </button>
      </section>

      <p className="colophon band">HolyMarket · цифровой маркетплейс в Telegram</p>
    </div>
  );
}

/** A big platform tile: the owner's picture or the platform colours, the name set large. */
function CatTile({ slug, title, mark, min, big, onOpen }: { slug: string; title: string; mark: string; min: number | null; big: boolean; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const bg = categoryBg(slug);
  return (
    <button className={`cat-tile ${big ? "big" : ""}`} style={{ background: gradientOf(slug, mark) }} onClick={onOpen}>
      {bg && !broken ? <img src={bg.src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : <span className="ct-mark" aria-hidden="true">{mark}</span>}
      <span className="ct-copy">
        <span className="ct-kick">{min != null ? `от ${money(min)}` : "Аккаунты"}</span>
        <b>{title}</b>
      </span>
      <span className="ct-go" aria-hidden="true">→</span>
    </button>
  );
}

/** The search entry: a large field with suggestions turning inside it. */
function SearchLauncher({ cats, onOpen }: { cats: string[]; onOpen: () => void }) {
  const hints = cats.length ? cats.slice(0, 6).map((c) => `аккаунт ${c}`) : ["аккаунт Steam", "Telegram Stars", "подарки"];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (hints.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => !document.hidden && setI((x) => (x + 1) % hints.length), 2600);
    return () => clearInterval(t);
  }, [hints.length]);
  return (
    <button className="finder" onClick={onOpen} aria-label="Поиск">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
      <span className="finder-q">Найти <span className="finder-hint" key={i}>{hints[i % hints.length]}</span></span>
      <span className="finder-key" aria-hidden="true">Поиск</span>
    </button>
  );
}

function Poster({ it, rank, onOpen }: { it: ListItem; rank: number; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const [bgBroken, setBgBroken] = useState(false);
  const bg = lotBg(it.category, it.id);
  const sub = it.summary.slice(0, 2).map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ");
  return (
    <button className="poster" onClick={onOpen}>
      <div className="poster-cover" style={{ background: gradientOf(it.category, it.mark) }}>
        {it.image && !broken ? <img src={it.image} alt="" loading="lazy" onError={() => setBroken(true)} />
          : bg && !bgBroken ? <img className={`lot-bg ${bg.crop ? "crop" : ""}`} src={bg.src} style={bg.pos ? { objectPosition: bg.pos } : undefined} alt="" loading="lazy" decoding="async" onError={() => setBgBroken(true)} />
          : <span className="lot-mark">{it.mark}</span>}
        <span className="poster-rank">{String(rank).padStart(2, "0")}</span>
      </div>
      <span className="poster-price">{money(it.price)}</span>
      <b>{it.title}</b>
      {sub && <span className="sub">{sub}</span>}
    </button>
  );
}
