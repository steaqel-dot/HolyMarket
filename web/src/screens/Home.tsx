import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Mark } from "../ui/kit";
import { lotBg } from "../categoryBg";
import { CatScene } from "../ui/CatScene";
import { Holi } from "../ui/HoliLazy";
import { useMediaVersion } from "../media";
import { readRecentQueries, readViewed, type Viewed } from "../recent";
import type { Emotion } from "../holi/types";

/** Platforms shown as living worlds on the home page, in this order when present. */
const WORLD_ORDER = ["steam", "telegram", "fortnite", "riot", "mihoyo", "supercell"];
const WORLD_SUB: Record<string, string> = {
  steam: "Библиотеки, инвентари, часы в CS2 и Dota 2",
  telegram: "Старые аккаунты, Premium, каналы и юзернеймы",
  fortnite: "Редкие скины, V-Bucks и боевые пропуски",
  riot: "Ранги до Radiant, скины и VP",
  mihoyo: "Genshin, Star Rail и ZZZ — 5★ персонажи",
  supercell: "Brawl Stars, Clash of Clans, Clash Royale",
};
const WORLD_EVERY = 7000;
type Data = { items: ListItem[] | null; min: number | null; err: string | null };
const EMPTY: Data = { items: null, min: null, err: null };

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  useMediaVersion();
  const cats = nav.meta?.categories ?? [];
  const worlds = [
    ...WORLD_ORDER.map((s) => cats.find((c) => c.slug === s)).filter((c): c is NonNullable<typeof c> => !!c),
    ...cats.filter((c) => !WORLD_ORDER.includes(c.slug)),
  ].slice(0, 6);

  // Lots per platform: newest (the world's top lot and the shelf) and the cheapest price.
  const [data, setData] = useState<Record<string, Data>>({});
  const asked = useRef(new Set<string>());
  const load = (slug: string) => {
    if (asked.current.has(slug)) return;
    asked.current.add(slug);
    const put = (p: Partial<Data>) => setData((d) => ({ ...d, [slug]: { ...(d[slug] ?? EMPTY), ...p } }));
    api<{ items: ListItem[] }>(`/accounts/search?category=${slug}&sort=newest&page=1`)
      .then((r) => put({ items: r.items }))
      .catch((e) => { put({ err: e.message }); asked.current.delete(slug); });
    api<{ items: ListItem[] }>(`/accounts/search?category=${slug}&sort=cheap&page=1`)
      .then((r) => put({ min: r.items[0]?.price ?? null }))
      .catch(() => {});
  };
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => { if (active) api<{ counts: Record<string, number> }>("/accounts/counts").then((r) => setCounts(r.counts ?? {})).catch(() => {}); }, [active]);

  // The world turns on its own; a tap or swipe pauses that for a while.
  const [idx, setIdx] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const touched = useRef(0);
  const go = (n: number, byHand = true) => {
    if (!worlds.length) return;
    const next = (n + worlds.length) % worlds.length;
    if (next === idx) return;
    if (byHand) { touched.current = Date.now(); haptic("select"); }
    setPrev(idx); setIdx(next);
  };
  useEffect(() => {
    const cur = worlds[idx], next = worlds[(idx + 1) % Math.max(worlds.length, 1)];
    if (cur) load(cur.slug);
    if (next) load(next.slug);
  }, [idx, worlds.map((c) => c.slug).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active || worlds.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      if (document.hidden || Date.now() - touched.current < 12000) return;
      setIdx((i) => { setPrev(i); return (i + 1) % worlds.length; });
    }, WORLD_EVERY);
    return () => clearInterval(t);
  }, [active, worlds.length]);
  useEffect(() => {
    if (prev == null) return;
    const t = setTimeout(() => setPrev(null), 950);
    return () => clearTimeout(t);
  }, [prev, idx]);

  const cur = worlds[idx];
  const curData = cur ? data[cur.slug] : undefined;
  const curItems = cur && curData?.items ? curData.items.filter((it) => it.category === cur.slug) : null;
  const byViews = curItems ? [...curItems].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)) : null;
  const top = byViews?.[0] ?? null;
  const popular = byViews ? byViews.slice(0, 10) : null;

  const swipe = useRef<number | null>(null);
  const swiped = useRef(false);
  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const openItem = (id: number) => { haptic("light"); nav.push({ name: "item", id }); };

  // Personal bits, read from this device whenever the home page comes back.
  const [viewed, setViewed] = useState<Viewed[]>(readViewed);
  const [queries, setQueries] = useState<string[]>(readRecentQueries);
  useEffect(() => { if (active) { setViewed(readViewed()); setQueries(readRecentQueries()); } }, [active]);

  const hour = new Date().getHours();
  const name = nav.me?.firstName?.trim().split(/\s+/)[0];
  const hello = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const mood: Emotion = hour < 6 ? "sleepy" : hour < 11 ? "neutral" : "curious";
  const dir = prev == null ? 1 : idx > prev ? 1 : -1;
  let n = 0;
  const no = () => String(++n).padStart(2, "0");

  return (
    <div className="home">
      <header className="mast band rise">
        <p className="kicker">{new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}</p>
        <div className="mast-row">
          <h1 className="display">{hello}{name ? `, ${name}` : ""}.<br /><em>Что ищем сегодня?</em></h1>
          <Holi size={80} emotion={mood} greet={hour < 6 ? "yawn" : "hello"} look="pointer" className="mast-holi" />
        </div>
      </header>

      <div className="band">
        <SearchLauncher cats={cats.map((c) => c.title)} onOpen={() => { haptic("light"); nav.push({ name: "search" }); }} />
        {queries.length > 0 && worlds[0] && (
          <div className="recent-q scroll">
            <span className="kicker">Вы искали</span>
            {queries.map((q) => <button key={q} className="chip" onClick={() => { haptic("light"); nav.push({ name: "catalog", cat: (cur ?? worlds[0]).slug, q }); }}>{q}</button>)}
          </div>
        )}
      </div>

      {/* Living worlds: one platform at a time, each with its own moving scene. */}
      <section className="worlds">
        <div className="world-rail scroll band" role="tablist" aria-label="Платформы">
          {worlds.map((c, i) => (
            <button key={c.slug} role="tab" aria-selected={i === idx} className={i === idx ? "on" : ""} onClick={() => go(i)}>
              <span className="wr-no">{String(i + 1).padStart(2, "0")}</span>{c.title}
              {i === idx && <i className="wr-bar" key={`b${idx}`} />}
            </button>
          ))}
        </div>
        <div className="band">
          {!cur ? <div className="world sk" aria-busy="true" /> : (
            <div className="world" role="button" tabIndex={0} aria-label={`Открыть ${cur.title}`}
              style={{ ["--dir" as string]: dir }}
              onPointerDown={(e) => { swipe.current = e.clientX; swiped.current = false; }}
              onPointerUp={(e) => {
                const dx = swipe.current == null ? 0 : e.clientX - swipe.current;
                swipe.current = null;
                if (Math.abs(dx) > 40) { swiped.current = true; go(idx + (dx < 0 ? 1 : -1)); }
              }}
              onClick={() => { if (!swiped.current) open(cur.slug); }}
              onKeyDown={(e) => e.key === "Enter" && open(cur.slug)}>
              {prev != null && worlds[prev] && prev !== idx && (
                <div className="world-layer out" key={`o${prev}`}><CatScene slug={worlds[prev].slug} /></div>
              )}
              <div className="world-layer in" key={`i${idx}`}><CatScene slug={cur.slug} /></div>
              <div className="world-copy" key={`t${idx}`}>
                <span className="kicker">Мир {String(idx + 1).padStart(2, "0")} / {String(worlds.length).padStart(2, "0")}</span>
                <h2 className="world-title">{cur.title}</h2>
                <p className="world-sub">{WORLD_SUB[cur.slug] ?? "Проверенные аккаунты с гарантией"}</p>
                <div className="world-stats">
                  <span><b>{curData?.min != null ? money(curData.min) : "—"}</b>от</span>
                  <span><b>{counts[cur.slug] != null ? counts[cur.slug].toLocaleString("ru-RU") : "—"}</b>лотов</span>
                  <span><b>0 мин</b>выдача</span>
                </div>
              </div>
              {top ? (
                <button className="world-lot" key={`l${idx}`} onClick={(e) => { e.stopPropagation(); if (!swiped.current) openItem(top.id); }}>
                  <Mark mark={top.mark} image={top.image} cat={top.category} size={40} />
                  <span className="t"><span className="kicker">Хит</span><b>{top.title}</b></span>
                  <span className="price-pill">{money(top.price)}</span>
                </button>
              ) : !curData?.err && !(curData?.items && curData.items.length === 0) && <div className="world-lot sk-strip" aria-busy="true" />}
            </div>
          )}
        </div>
      </section>

      {cur && (
        <section className="sect">
          <div className="sect-head band"><span className="idx">{no()}</span><h2>Популярное в {cur.title}</h2><button className="link" onClick={() => open(cur.slug)}>Все</button></div>
          <div className="posters scroll band" key={cur.slug}>
            {curData?.err ? <p className="small muted">{curData.err}</p>
              : !popular ? Array.from({ length: 3 }, (_, i) => <div key={i} className="poster"><div className="poster-cover sk" /></div>)
              : popular.length === 0 ? <p className="small muted">Пока нет предложений.</p>
              : popular.map((it, i) => <Poster key={it.id} it={it} rank={i + 1} onOpen={() => openItem(it.id)} />)}
          </div>
        </section>
      )}

      {cats.length > worlds.length && (
        <section className="sect band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>Ещё платформы</h2><button className="link" onClick={() => { haptic("light"); nav.push({ name: "accounts" }); }}>Все {cats.length}</button></div>
          <div className="more-cats">
            {cats.filter((c) => !worlds.includes(c)).map((c) => (
              <button key={c.slug} className="chip" onClick={() => open(c.slug)}>{c.title}</button>
            ))}
          </div>
        </section>
      )}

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
