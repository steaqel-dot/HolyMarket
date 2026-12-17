// Home: the shop window — a hero with search, the week's hit, curated
// selections, new arrivals and one door into the category worlds.
import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Mark } from "../ui/kit";
import { lotBg } from "../categoryBg";
import { LotCard } from "../ui/LotCard";
import { WorldScene } from "../ui/WorldScene";
import { Holi } from "../ui/HoliLazy";
import { useMediaVersion } from "../media";
import { readRecentQueries, readViewed, type Viewed } from "../recent";
import type { Emotion } from "../holi/types";

const FEATURED = ["steam", "telegram", "fortnite", "riot", "mihoyo", "supercell"];
type Pick = "top" | "new" | "cheap";
const PICKS: { id: Pick; label: string }[] = [{ id: "top", label: "Популярное" }, { id: "new", label: "Новинки" }, { id: "cheap", label: "Недорого" }];

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  useMediaVersion();
  const cats = nav.meta?.categories ?? [];
  const worlds = FEATURED.map((s) => cats.find((c) => c.slug === s)).filter((c): c is NonNullable<typeof c> => !!c);
  const lead = worlds[0] ?? cats[0];

  // Real lots of the lead platform: newest and cheapest.
  const [fresh, setFresh] = useState<ListItem[] | null>(null);
  const [cheap, setCheap] = useState<ListItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const loaded = useRef("");
  useEffect(() => {
    if (!active || !lead || loaded.current === lead.slug) return;
    loaded.current = lead.slug; setErr(null);
    api<{ items: ListItem[] }>(`/accounts/search?category=${lead.slug}&sort=newest&page=1`)
      .then((r) => setFresh(r.items.filter((it) => it.category === lead.slug)))
      .catch((e) => { setErr(e.message); loaded.current = ""; });
    api<{ items: ListItem[] }>(`/accounts/search?category=${lead.slug}&sort=cheap&page=1`)
      .then((r) => setCheap(r.items.filter((it) => it.category === lead.slug))).catch(() => {});
  }, [active, lead?.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (active) api<{ counts: Record<string, number> }>("/accounts/counts").then((r) => setCounts(r.counts ?? {})).catch(() => {}); }, [active]);

  const byViews = fresh ? [...fresh].sort((a, b) => (b.views ?? 0) - (a.views ?? 0)) : null;
  const hit = byViews?.[0] ?? null;
  const [pick, setPick] = useState<Pick>("top");
  const list = pick === "top" ? byViews?.slice(1, 6) : pick === "new" ? fresh?.slice(0, 5) : cheap?.slice(0, 5);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  // The door to the catalog shows one world at a time, changing slowly.
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!active || worlds.length < 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => !document.hidden && setW((i) => (i + 1) % worlds.length), 6000);
    return () => clearInterval(t);
  }, [active, worlds.length]);
  const world = worlds[w % Math.max(worlds.length, 1)];

  const [viewed, setViewed] = useState<Viewed[]>(readViewed);
  const [queries, setQueries] = useState<string[]>(readRecentQueries);
  useEffect(() => { if (active) { setViewed(readViewed()); setQueries(readRecentQueries()); } }, [active]);

  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const openItem = (id: number) => { haptic("light"); nav.push({ name: "item", id }); };
  const hour = new Date().getHours();
  const name = nav.me?.firstName?.trim().split(/\s+/)[0];
  const hello = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const mood: Emotion = hour < 6 ? "sleepy" : hour < 11 ? "neutral" : "curious";
  let n = 0;
  const no = () => String(++n).padStart(2, "0");

  return (
    <div className="home">
      {/* Hero: the shop itself — what it is, how much is in it, where to search. */}
      <section className="band">
        <div className="front">
          <i className="front-glow" aria-hidden="true" />
          <div className="front-top">
            <span className="kicker">{hello}{name ? `, ${name}` : ""}</span>
            <Holi size={74} emotion={mood} greet={hour < 6 ? "yawn" : "hello"} look="pointer" className="front-holi" />
          </div>
          <h1 className="front-title">Цифровой маркет<br /><em>без лишнего шума.</em></h1>
          <p className="front-lead">Игровые аккаунты, Telegram Stars, Premium и подарки. Проверка перед оплатой, выдача сразу.</p>
          <div className="front-stats">
            <span><b>{total ? total.toLocaleString("ru-RU") : "—"}</b>лотов</span>
            <span><b>{cats.length || "—"}</b>платформ</span>
            <span><b>0 мин</b>выдача</span>
          </div>
          <SearchLauncher cats={cats.map((c) => c.title)} onOpen={() => { haptic("light"); nav.push({ name: "search" }); }} />
          {queries.length > 0 && lead && (
            <div className="recent-q scroll">
              <span className="kicker">Вы искали</span>
              {queries.map((q) => <button key={q} className="chip" onClick={() => { haptic("light"); nav.push({ name: "catalog", cat: lead.slug, q }); }}>{q}</button>)}
            </div>
          )}
        </div>
      </section>

      {/* The week's hit: one lot, set large. */}
      {lead && (
        <section className="sect band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>Хит недели</h2><button className="link" onClick={() => open(lead.slug)}>{lead.title}</button></div>
          {err ? <p className="small muted">{err}</p> : !hit ? <div className="feature sk" aria-busy="true" /> : (
            <button className="feature" onClick={() => openItem(hit.id)}>
              <FeatureCover it={hit} />
              <span className="feature-copy">
                <span className="kicker">{hit.categoryTitle} · {hit.guarantee ? `гарантия ${hit.guarantee}` : "выдача сразу"}</span>
                <b>{hit.title}</b>
                {hit.summary.length > 0 && <span className="feature-sub">{hit.summary.slice(0, 2).map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ")}</span>}
                <span className="feature-foot"><span className="feature-price">{money(hit.price)}</span><span className="feature-go">Смотреть →</span></span>
              </span>
            </button>
          )}
        </section>
      )}

      {/* Selections: a ranked list, not another grid of cards. */}
      {lead && (
        <section className="sect band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>Подборки</h2></div>
          <div className="picks" role="tablist">
            {PICKS.map((p) => <button key={p.id} role="tab" aria-selected={pick === p.id} className={pick === p.id ? "on" : ""} onClick={() => { haptic("select"); setPick(p.id); }}>{p.label}</button>)}
          </div>
          <ol className="ranked" key={pick}>
            {!list ? Array.from({ length: 5 }, (_, i) => <li key={i} className="rk sk-row"><span className="sk line w70" /></li>)
              : list.length === 0 ? <li className="small muted">Пока нет предложений.</li>
              : list.map((it, i) => (
                <li key={it.id}>
                  <button className="rk" onClick={() => openItem(it.id)}>
                    <span className="rk-no">{String(i + 1).padStart(2, "0")}</span>
                    <Mark mark={it.mark} image={it.image} cat={it.category} size={44} />
                    <span className="rk-t"><b>{it.title}</b><span>{it.summary.slice(0, 2).map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ") || it.categoryTitle}</span></span>
                    <span className="rk-price">{money(it.price)}</span>
                  </button>
                </li>
              ))}
          </ol>
        </section>
      )}

      {/* One door into the category worlds. */}
      {world && (
        <section className="sect band">
          <button className="door" onClick={() => { haptic("light"); nav.tab({ name: "accounts" }); }}>
            <span className="door-world" key={world.slug}><WorldScene slug={world.slug} /></span>
            <span className="door-copy">
              <span className="kicker">Каталог · {cats.length} платформ</span>
              <b>Миры категорий</b>
              <span>Сейчас: {world.title}</span>
            </span>
            <span className="door-go" aria-hidden="true">→</span>
          </button>
        </section>
      )}

      {fresh && fresh.length > 0 && lead && (
        <section className="sect">
          <div className="sect-head band"><span className="idx">{no()}</span><h2>Только что в {lead.title}</h2><button className="link" onClick={() => open(lead.slug)}>Все</button></div>
          <div className="posters scroll band">
            {fresh.slice(0, 8).map((it, i) => <Poster key={it.id} it={it} rank={i + 1} onOpen={() => openItem(it.id)} />)}
          </div>
        </section>
      )}

      {cheap && cheap.length > 3 && (
        <section className="sect band">
          <div className="sect-head"><span className="idx">{no()}</span><h2>До первой покупки</h2></div>
          <div className="grid">{cheap.slice(0, 4).map((it) => <LotCard key={it.id} it={it} onOpen={() => openItem(it.id)} />)}</div>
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

function FeatureCover({ it }: { it: ListItem }) {
  const [broken, setBroken] = useState(false);
  const bg = lotBg(it.category, it.id);
  return (
    <span className="feature-cover" style={{ background: gradientOf(it.category, it.mark) }}>
      {it.image && !broken ? <img src={it.image} alt="" onError={() => setBroken(true)} />
        : bg ? <img src={bg.src} alt="" onError={() => setBroken(true)} />
        : <span className="feature-mark">{it.mark}</span>}
    </span>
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
