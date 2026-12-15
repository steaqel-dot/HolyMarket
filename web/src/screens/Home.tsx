import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type ListItem } from "../api";
import { gradientOf } from "../format";
import { haptic } from "../tg";
import { LotCard, LotSkeletons } from "../ui/LotCard";
import { RENT_MARK, RENT_SUB, rentMeta, type RentMeta } from "../rent";
import { setCurrency, useMoney } from "../money";
import { AnimatedMoney, Icon, ICONS } from "../ui/parts";

const SLIDES = [
  { kicker: "ГАРАНТИЯ НА ЛОТЫ", title: "Игровые аккаунты\nс проверкой при покупке", cta: "Смотреть", go: "catalog" },
  { kicker: "МГНОВЕННАЯ ВЫДАЧА", title: "Данные для входа —\nсразу после оплаты", cta: "Мои покупки", go: "orders" },
  { kicker: "ПОПОЛНЕНИЕ", title: "Баланс в USD₮ и Gram\nза пару минут", cta: "Пополнить", go: "topup" },
] as const;

const FIRST_TILES = 5;

export function Home({ nav, active }: { nav: Nav; active: boolean }) {
  const cats = nav.meta?.categories ?? [];
  const [more, setMore] = useState(false);
  const first = cats[0];
  const [fresh, setFresh] = useState<ListItem[] | null>(null);
  const [freshErr, setFreshErr] = useState<string | null>(null);
  const { currency, tonUsd } = useMoney();

  useEffect(() => {
    if (!first) return;
    setFresh(null); setFreshErr(null);
    api<{ items: ListItem[] }>(`/accounts/search?category=${first.slug}&sort=newest&page=1`)
      .then((r) => setFresh(r.items.slice(0, 10)))
      .catch((e) => setFreshErr(e.message));
  }, [first?.slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const [rent, setRent] = useState<RentMeta | null>(null);
  useEffect(() => { if (active) rentMeta().then(setRent).catch(() => {}); }, [active]);
  const rentCats = rent?.available ? rent.categories.filter((c) => c.enabled) : [];

  const shown = more ? cats : cats.slice(0, FIRST_TILES);
  const open = (slug: string) => { haptic("light"); nav.push({ name: "catalog", cat: slug }); };
  const me = nav.me;
  const hello = me?.firstName ? `Привет, ${me.firstName}` : "Баланс";

  return (
    <div className="home">
      <div className="band rise">
        <div className="wallet">
          <div className="wallet-top">
            <span className="eyebrow">{hello}</span>
            <div className="cur" role="radiogroup" aria-label="Валюта">
              <button role="radio" aria-checked={currency === "usd"} className={currency === "usd" ? "on" : ""} onClick={() => { haptic("select"); setCurrency("usd"); }}>USD</button>
              <button role="radio" aria-checked={currency === "gram"} className={currency === "gram" ? "on" : ""} disabled={!tonUsd} onClick={() => { haptic("select"); setCurrency("gram"); }}>Gram</button>
            </div>
          </div>
          <p className="wallet-amount">{me ? <AnimatedMoney value={me.balance} /> : <span className="sk line w40" style={{ display: "inline-block", height: 44 }} />}</p>
          <p className="wallet-sub">Доступно для покупок и аренды</p>
          <div className="wallet-actions">
            <button className="btn" onClick={() => { haptic("light"); nav.push({ name: "topup" }); }}><span aria-hidden="true">+</span> Пополнить</button>
            <button className="btn ghost" onClick={() => { haptic("light"); nav.push({ name: "history" }); }}>История</button>
          </div>
        </div>

        <button className="search-fake" onClick={() => { haptic("light"); nav.tab({ name: "search" }); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4a7 7 0 105.3 11.6L20 19.3M11 4a7 7 0 017 7" /></svg>
          Поиск аккаунтов
        </button>

        <div className="shelf-head"><h2>Сервисы</h2></div>
        <div className="bento">
          {first && (
            <button className="svc wide feature" onClick={() => open(first.slug)}>
              <span className="svc-glyph"><Icon d={ICONS.game} /></span>
              <span className="svc-text"><b>Игровые аккаунты</b><span>{cats.length} {plural(cats.length, "платформа", "платформы", "платформ")} · гарантия и выдача сразу</span></span>
              <span className="svc-arrow" aria-hidden="true">→</span>
              <span className="svc-stack" aria-hidden="true">
                {cats.slice(0, 3).map((c) => <i key={c.slug} style={{ background: gradientOf(c.slug, c.mark) }}>{c.mark}</i>)}
              </span>
            </button>
          )}
          {rentCats.map((c, i) => (
            <button key={c.slug} className={`svc ${rentCats.length % 2 === 1 && i === rentCats.length - 1 ? "wide" : ""}`}
              onClick={() => { haptic("light"); nav.push({ name: "rent", cat: c.slug }); }}>
              <span className="svc-glyph">{RENT_MARK[c.slug]}</span>
              <span className="svc-text"><b>{RENT_TITLE[c.slug] ?? c.title}</b><span>{RENT_SUB[c.slug]}</span></span>
            </button>
          ))}
        </div>
      </div>

      {cats.length > 0 && (
        <>
          <div className="shelf-head band"><h2>Платформы</h2></div>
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
        </>
      )}

      <div className="shelf-head band"><h2>Для вас</h2></div>
      <Banner active={active} onGo={(g) => {
        haptic("light");
        if (g === "catalog" && first) nav.push({ name: "catalog", cat: first.slug });
        else if (g === "orders") nav.tab({ name: "orders" });
        else if (g === "topup") nav.push({ name: "topup" });
      }} />

      {first && (
        <>
          <div className="shelf-head band">
            <h2>Популярное</h2>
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

const RENT_TITLE: Record<string, string> = { numbers: "Анонимные номера", usernames: "Юзернеймы", gifts: "Подарки" };

function plural(n: number, one: string, few: string, many: string) {
  const a = n % 10, b = n % 100;
  if (a === 1 && b !== 11) return one;
  if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return few;
  return many;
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
          <div key={s.kicker} className="slide">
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
