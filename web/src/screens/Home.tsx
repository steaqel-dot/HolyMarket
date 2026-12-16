import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";
import { haptic } from "../tg";
import { Mark } from "../ui/kit";
import { lotBg } from "../categoryBg";
import { rentMeta, type RentMeta } from "../rent";
import { smmMeta } from "../smm";
import { fragMeta, type FragMeta } from "../stars";
import { HitArt } from "../ui/HitArt";

const HIT_PLATFORMS = 6;
const HIT_EVERY = 6000;
type HitData = { items: ListItem[] | null; min: number | null; err: string | null };
const EMPTY: HitData = { items: null, min: null, err: null };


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

  // «Сервисы»: round shortcuts, only for sections that are switched on.
  const RENT_SC: Record<string, { cls: string; glyph: string; title: string }> = {
    gifts: { cls: "gifts", glyph: "🎁", title: "Подарки" },
    usernames: { cls: "usernames", glyph: "@", title: "Юзернеймы" },
    numbers: { cls: "numbers", glyph: "☎", title: "Номера" },
  };
  const shortcuts: { id: string; cls: string; glyph: string; title: string; go: () => void }[] = [
    { id: "accounts", cls: "accounts", glyph: "🎮", title: "Аккаунты", go: () => nav.push({ name: "accounts" }) },
    ...(frag?.available && frag.stars.enabled ? [{ id: "stars", cls: "stars", glyph: "⭐", title: "Stars", go: () => nav.push({ name: "stars", kind: "stars" as const }) }] : []),
    ...(frag?.available && frag.premium.enabled && frag.premium.periods.length > 0 ? [{ id: "premium", cls: "premium", glyph: "💜", title: "Premium", go: () => nav.push({ name: "stars", kind: "premium" as const }) }] : []),
    ...(smmOn ? [{ id: "smm", cls: "smm", glyph: "📈", title: "Накрутка", go: () => nav.push({ name: "smm" }) }] : []),
    ...rentCats.filter((c, i) => RENT_SC[c.slug] && rentCats.findIndex((x) => x.slug === c.slug) === i).map((c) => ({ id: `rent-${c.slug}`, ...RENT_SC[c.slug], go: () => nav.push({ name: "rent", cat: c.slug }) })),
    { id: "all", cls: "all", glyph: "＋", title: "Все", go: () => nav.tab({ name: "hub" }) },
  ];

  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const openItem = (id: number) => { haptic("light"); nav.push({ name: "item", id }); };

  return (
    <div className="home">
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
                <div className="hit-kicker">ХИТ НЕДЕЛИ · {cur.title.toUpperCase()}</div>
                <div className="hit-title">{`Аккаунты ${cur.title}\n${curData?.min != null ? `от ${money(curData.min)}` : "с гарантией"}`}</div>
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

      <div className="shelf-head band"><h2>Сервисы</h2></div>
      <div className="band">
        <div className="sc-grid">
          {shortcuts.map((sc) => (
            <button key={sc.id} className="sc-item" onClick={() => { haptic("light"); sc.go(); }}>
              <i className={`sc-ic ${sc.cls}`} aria-hidden="true">{sc.glyph}</i>
              <span>{sc.title}</span>
            </button>
          ))}
        </div>
        {frag?.available && frag.stars.enabled && (
          <button className="sc-feat" onClick={() => { haptic("light"); nav.push({ name: "stars", kind: "stars" }); }}>
            <span className="sc-feat-gl" aria-hidden="true">⭐</span>
            <b>Telegram Stars</b>
            <span>Подарок другу за пару минут</span>
            <span className="sc-feat-go">Купить</span>
          </button>
        )}
      </div>
    </div>
  );
}

function Poster({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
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
        <span className="poster-price">{money(it.price)}</span>
      </div>
      <b>{it.title}</b>
      {sub && <span className="sub">{sub}</span>}
    </button>
  );
}
