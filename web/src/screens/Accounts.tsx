import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import type { Meta } from "../api";
import { haptic } from "../tg";
import { CatScene } from "../ui/CatScene";

const TAGLINE: Record<string, string> = {
  telegram: "Premium, Stars, старые аккаунты",
  steam: "Библиотеки игр, Prime, инвентарь",
  fortnite: "Скины, V-Bucks, боевой пропуск",
  riot: "Ранги Valorant и League of Legends",
  mihoyo: "Genshin, Star Rail, ZZZ",
  supercell: "Brawl Stars, Clash Royale, CoC",
  epicgames: "Игры из библиотеки Epic",
  battlenet: "Overwatch, Diablo, WoW",
  ea: "EA FC, Apex, Battlefield",
  uplay: "Rainbow Six, Far Cry, AC",
  roblox: "Robux, лимитки, старые аккаунты",
  minecraft: "Лицензия Java и Bedrock",
  "world-of-tanks": "Премиум-техника и золото",
  "wot-blitz": "Мобильные танки, X уровень",
  "escape-from-tarkov": "Издания, уровни, рубли",
  socialclub: "GTA V и RDR 2",
  warface: "Донат-оружие и ранги",
  discord: "Аккаунты и серверы",
};

/** "Аккаунты": every platform as a living card that opens its catalog. */
export function Accounts({ nav }: { nav: Nav }) {
  const cats = nav.meta?.categories ?? [];
  return (
    <div className="accounts">
      <section className="band hero">
        <h1>Аккаунты</h1>
        <p className="muted">Проверенные аккаунты {cats.length ? `${cats.length} платформ` : "популярных платформ"} с гарантией. Данные для входа — сразу после оплаты.</p>
      </section>
      <div className="acc-grid band">
        {cats.length === 0
          ? Array.from({ length: 6 }, (_, i) => <div key={i} className="acc-card sk" />)
          : cats.map((c, i) => <AccCard key={c.slug} c={c} wide={i === 0} onOpen={() => { haptic("light"); nav.push({ name: "catalog", cat: c.slug }); }} />)}
      </div>
    </div>
  );
}

type Cat = Meta["categories"][number];

function AccCard({ c, wide, onOpen }: { c: Cat; wide: boolean; onOpen: () => void }) {
  // Animate only while the card is on screen.
  const ref = useRef<HTMLButtonElement>(null);
  const [run, setRun] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setRun(true); return; }
    const io = new IntersectionObserver(([e]) => setRun(e.isIntersecting), { rootMargin: "60px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <button ref={ref} className={`acc-card ${wide ? "wide" : ""} ${run ? "run" : ""}`} onClick={onOpen}>
      <CatScene slug={c.slug} />
      <span className="acc-text">
        <b>{c.title}</b>
        <span>{TAGLINE[c.slug] ?? "Проверенные аккаунты с гарантией"}</span>
      </span>
      <span className="acc-go" aria-hidden="true">→</span>
    </button>
  );
}
