import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { haptic } from "../tg";
import { LotCard, LotSkeletons } from "../ui/LotCard";
import { RENT_MARK, RENT_SUB, rentMeta, type RentMeta } from "../rent";
import { fragMeta, type FragMeta } from "../stars";
import { PremiumIcon, StarIcon } from "./Stars";

const SLIDES = [
  { kicker: "ГАРАНТИЯ НА ЛОТЫ", title: "Игровые аккаунты\nс проверкой при покупке", cta: "Смотреть", bg: "linear-gradient(120deg,#ff2bd6,#6d28ff 60%,#2f1a8a)", go: "catalog" },
  { kicker: "МГНОВЕННАЯ ВЫДАЧА", title: "Логин и пароль —\nсразу после оплаты", cta: "Мои покупки", bg: "linear-gradient(120deg,#00c2ff,#6d28ff 65%,#2a1a6e)", go: "orders" },
  { kicker: "ПОПОЛНЕНИЕ", title: "Баланс в TON и USD₮\nза пару минут", cta: "Пополнить", bg: "linear-gradient(120deg,#3ddc84,#0ea5e9 55%,#1e2a78)", go: "topup" },
] as const;

const FIRST_TILES = 5;

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const [more, setMore] = useState(false);
  const first = cats[0];
  const [fresh, setFresh] = useState<ListItem[] | null>(null);
  const [freshErr, setFreshErr] = useState<string | null>(null);

  useEffect(() => {
    if (!first) return;
    setFresh(null); setFreshErr(null);
    api<{ items: ListItem[] }>(`/accounts/search?category=${first.slug}&sort=newest&page=1`)
      .then((r) => setFresh(r.items.slice(0, 10)))
      .catch((e) => setFreshErr(e.message));
  }, [first?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const [rent, setRent] = useState<RentMeta | null>(null);
  useEffect(() => { if (active) rentMeta().then(setRent).catch(() => {}); }, [active]);
  const [frag, setFrag] = useState<FragMeta | null>(null);
  useEffect(() => { if (active) fragMeta().then(setFrag).catch(() => {}); }, [active]);
  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled) : [];

  const shown = more ? cats : cats.slice(0, FIRST_TILES);
  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };

  return (
    <div className="home">
      <Banner active={active} onGo={(g) => {
        haptic("light");
        if (g === "catalog" && first) nav.push({ name: "catalog", cat: first.slug });
        else if (g === "orders") nav.tab({ name: "orders" });
        else if (g === "topup") nav.push({ name: "topup" });
      }} />

      <div className="tiles band">
        {shown.map((c) => (
          <button key={c.slug} className="tile" style={{ background: gradientOf(c.slug, c.mark) }} onClick={() => open(c.slug)}>
            <span className="tile-mark">{c.mark}</span>
            <b>{c.title}</b>
          </button>
        ))}
        {!more && cats.length > FIRST_TILES && (
          <button className="tile more" onClick={() => { haptic("select"); setMore(true); }}>
            <span className="tile-mark">+{cats.length - FIRST_TILES}</span>
            <b>Все игры</b>
          </button>
        )}
      </div>

      {frag?.available && (
        <>
          <div className="shelf-head band"><h2>Telegram Stars и Premium</h2></div>
          <div className="frag-entries band">
            {frag.stars.enabled && (
              <button className="frag-entry stars" onClick={() => { haptic("light"); nav.push({ name: "stars", kind: "stars" }); }}>
                <StarIcon />
                <b>Stars</b>
                <span className="small">от {frag.stars.prices[0] ? `${frag.stars.prices[0].quantity} шт.` : `${frag.stars.min} шт.`}</span>
              </button>
            )}
            {frag.premium.enabled && frag.premium.periods.length > 0 && (
              <button className="frag-entry premium" onClick={() => { haptic("light"); nav.push({ name: "stars", kind: "premium" }); }}>
                <PremiumIcon />
                <b>Premium</b>
                <span className="small">{frag.premium.periods.map((p) => p.months).join(" · ")} мес.</span>
              </button>
            )}
          </div>
        </>
      )}

      {rentCats.length > 0 && (
        <>
          <div className="shelf-head band"><h2>Аренда в Telegram</h2></div>
          <div className="rent-strip band">
            {rentCats.map((c) => (
              <button key={c.slug} className="rent-entry" onClick={() => { haptic("light"); nav.push({ name: "rent", cat: c.slug }); }}>
                <span className={`rent-glyph ${c.slug}`} aria-hidden="true">{RENT_MARK[c.slug]}</span>
                <span className="rent-entry-text"><b>{c.title}</b><span className="muted small">{RENT_SUB[c.slug]}</span></span>
                <span className="rent-arrow" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        </>
      )}

      {first && (
        <>
          <div className="shelf-head band">
            <h2>Свежие лоты · {first.title}</h2>
            <button className="link" onClick={() => open(first.slug)}>Все</button>
          </div>
          <div className="shelf scroll band">
            {freshErr ? <p className="small muted">{freshErr}</p>
              : !fresh ? <LotSkeletons n={3} />
              : fresh.length === 0 ? <p className="small muted">Пока нет предложений.</p>
              : fresh.map((it) => <LotCard key={it.id} it={it} onOpen={() => nav.push({ name: "item", id: it.id })} />)}
          </div>
        </>
      )}
    </div>
  );
}

function Banner({ active, onGo }: { active: boolean; onGo: (g: (typeof SLIDES)[number]["go"]) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);
  const touched = useRef(0);

  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => {
      const el = track.current;
      if (!el || Date.now() - touched.current < 6000) return;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % SLIDES.length;
      el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
    }, 5000);
    return () => clearInterval(t);
  }, [active]);

  return (
    <div className="banner band">
      <div className="banner-track scroll" ref={track}
        onScroll={(e) => setIdx(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}
        onPointerDown={() => { touched.current = Date.now(); }}>
        {SLIDES.map((s) => (
          <div key={s.kicker} className="slide" style={{ background: s.bg }}>
            <span className="slide-kicker">{s.kicker}</span>
            <p className="slide-title">{s.title}</p>
            <button className="slide-cta" onClick={() => onGo(s.go)}>{s.cta} →</button>
          </div>
        ))}
      </div>
      <div className="dots" aria-hidden="true">{SLIDES.map((s, i) => <i key={s.kicker} className={i === idx ? "on" : ""} />)}</div>
    </div>
  );
}
