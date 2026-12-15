import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api, type Meta } from "../api";
import { categoryBg, catThumb } from "../categoryBg";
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
  discord: "Nitro, бусты, старые аккаунты",
  tiktok: "Подписчики, монеты, эфиры",
  instagram: "Подписчики, старые аккаунты",
  chatgpt: "Plus, Pro, автопродление",
  gifts: "Музыка, кино и другие подписки",
  vpn: "Оплаченные VPN-подписки",
};

type Group = "games" | "social";

// Social tiles on the «Соцсети» card: own glyphs and colours, no brand logos.
const SOCIAL_TILE: Record<string, { g: string; c: [string, string] }> = {
  telegram: { g: "✈", c: ["#3aa9f5", "#1d7fd8"] }, discord: { g: "☺", c: ["#818cf8", "#4f46e5"] },
  tiktok: { g: "♪", c: ["#22d3ee", "#f43f5e"] }, instagram: { g: "◎", c: ["#f7a541", "#d62f8a"] },
  chatgpt: { g: "✦", c: ["#34d399", "#059669"] }, gifts: { g: "★", c: ["#fbbf24", "#ea580c"] },
  vpn: { g: "⛨", c: ["#2dd4bf", "#0f766e"] },
};

/** "Аккаунты": first a choice of two big cards, then the platforms of that group. */
export function Accounts({ nav, group }: { nav: Nav; group?: Group }) {
  const all = nav.meta?.categories ?? [];
  const games = all.filter((c) => (c.group ?? "games") === "games");
  const social = all.filter((c) => c.group === "social");
  if (!group) {
    const open = (g: Group) => () => { haptic("light"); nav.push({ name: "accounts", group: g }); };
    const covers = ["steam", "fortnite", "riot"].map((s) => catThumb(s)).filter((x): x is string => !!x);
    const list = social.length ? social : [];
    const lanes = list.length >= 3 ? Array.from({ length: 4 }, (_, li) => {
      const k = (li * 2) % list.length; const l = [...list.slice(k), ...list.slice(0, k)]; return li % 2 ? l.reverse() : l;
    }) : null;
    return (
      <div className="accounts">
        <section className="band hero">
          <h1>Аккаунты</h1>
          <p className="muted">Проверенные аккаунты с гарантией. Данные для входа — сразу после оплаты.</p>
        </section>
        <div className="band hub-cards acc-pick">
          <button className="hub-card acc" onClick={open("games")}>
            <div className="hub-art" aria-hidden="true">
              {covers.map((src, i) => <img key={src} className={`hub-cover c${i}`} src={src} alt="" loading="lazy" />)}
            </div>
            <div className="hub-txt">
              <b>Игровые аккаунты</b>
              <span>{games.length ? `${games.length} платформ · ` : ""}Steam, Fortnite, Valorant и другие</span>
            </div>
            <span className="hub-go" aria-hidden="true">›</span>
          </button>
          <button className="hub-card social has-lanes" onClick={open("social")}>
            <div className="hub-art" aria-hidden="true">
              {lanes && (
                <div className="cv hub-gwall-wrap"><div className="cv-wall hub-gwall">{lanes.map((lane, li) => (
                  <div key={li} className="cv-row"><div className={`cv-track${li % 2 ? " rev" : ""}`} style={{ animationDuration: `${[40, 52, 36, 58][li]}s` }}>
                    {[...lane, ...lane, ...lane, ...lane].map((c, i) => {
                      const t = SOCIAL_TILE[c.slug] ?? { g: c.mark, c: ["#64748b", "#334155"] };
                      return (
                        <span key={i} className="hub-soc" style={{ background: `linear-gradient(135deg, ${t.c[0]}, ${t.c[1]})` }}>
                          <i>{t.g}</i><b>{c.title}</b>
                        </span>
                      );
                    })}
                  </div></div>))}</div></div>
              )}
            </div>
            <div className="hub-txt">
              <b>Соцсети</b>
              <span>Telegram, Discord, TikTok, ChatGPT и другие</span>
            </div>
            <span className="hub-go" aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    );
  }
  const inGroup = group === "games" ? games : social;
  // Steam (games) or Telegram (social) first and full width, then the rest two per row.
  const lead = group === "games" ? "steam" : "telegram";
  const cats = [...inGroup.filter((c) => c.slug === lead), ...inGroup.filter((c) => c.slug !== lead)];
  return (
    <div className="accounts">
      <section className="band hero">
        <h1>{group === "games" ? "Игровые аккаунты" : "Соцсети"}</h1>
        <p className="muted">{group === "games" ? "Аккаунты игр и лаунчеров" : "Аккаунты соцсетей, нейросетей и сервисов"} с гарантией. Данные для входа — сразу после оплаты.</p>
      </section>
      <div className="acc-grid v3 band">
        {cats.length === 0
          ? Array.from({ length: 6 }, (_, i) => <div key={i} className="acc-card sk" />)
          : cats.map((c, i) => <AccCard key={c.slug} c={c} wide={i === 0 && c.slug === lead} onOpen={() => { haptic("light"); nav.push({ name: "catalog", cat: c.slug }); }} />)}
      </div>
    </div>
  );
}

type Cat = Meta["categories"][number];

// Original 3D object + colour atmosphere per category (public/cat3d/*.webp).
const LOOK: Record<string, { obj: string; c1: string; c2: string }> = {
  steam: { obj: "steam", c1: "#2563eb", c2: "#60a5fa" },
  telegram: { obj: "telegram", c1: "#0ea5e9", c2: "#7dd3fc" },
  fortnite: { obj: "fortnite", c1: "#7c3aed", c2: "#c084fc" },
  riot: { obj: "riot", c1: "#e11d48", c2: "#fb7185" },
  mihoyo: { obj: "mihoyo", c1: "#7c3aed", c2: "#f0abfc" },
  supercell: { obj: "supercell", c1: "#f59e0b", c2: "#fde68a" },
  epicgames: { obj: "gamepad", c1: "#64748b", c2: "#e2e8f0" },
  battlenet: { obj: "gamepad", c1: "#0284c7", c2: "#7dd3fc" },
  ea: { obj: "gamepad", c1: "#ea580c", c2: "#fdba74" },
  uplay: { obj: "gamepad", c1: "#4f46e5", c2: "#a5b4fc" },
  socialclub: { obj: "gamepad", c1: "#ca8a04", c2: "#fde047" },
  roblox: { obj: "voxel", c1: "#475569", c2: "#cbd5e1" },
  minecraft: { obj: "voxel", c1: "#16a34a", c2: "#86efac" },
  "world-of-tanks": { obj: "shield", c1: "#65a30d", c2: "#d9f99d" },
  "wot-blitz": { obj: "shield", c1: "#d97706", c2: "#fcd34d" },
  "escape-from-tarkov": { obj: "crate", c1: "#78716c", c2: "#d6d3d1" },
  warface: { obj: "crate", c1: "#ea580c", c2: "#fdba74" },
  // No 3D object for these: the drawn scene is used.
  discord: { obj: "-", c1: "#6366f1", c2: "#a5b4fc" },
  tiktok: { obj: "-", c1: "#0891b2", c2: "#f472b6" },
  instagram: { obj: "-", c1: "#db2777", c2: "#f9a8d4" },
  chatgpt: { obj: "-", c1: "#059669", c2: "#6ee7b7" },
  gifts: { obj: "-", c1: "#ea580c", c2: "#fcd34d" },
  vpn: { obj: "-", c1: "#0f766e", c2: "#5eead4" },
};
function lookOf(slug: string) {
  if (LOOK[slug]) return LOOK[slug];
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return { obj: "gamepad", c1: `hsl(${h} 70% 45%)`, c2: `hsl(${h} 90% 75%)` };
}

// Owner-supplied card images (public/category-cards), used as-is.
const CARD_IMG: Record<string, string> = {
  steam: "steam.jpg", telegram: "telegram.jpg", fortnite: "fortnite.jpg", riot: "valorant-lol.jpg",
  mihoyo: "genshin-hsr-zzz.jpg", supercell: "supercell.jpg", epicgames: "epicgames.jpg", battlenet: "battlenet.jpg",
  ea: "ea.jpg", uplay: "ubisoft.jpg", socialclub: "rockstar.jpg", roblox: "roblox.jpg", minecraft: "minecraft.jpg",
  "world-of-tanks": "world-of-tanks.jpg", "wot-blitz": "wot-blitz.jpg", "escape-from-tarkov": "escape-from-tarkov.jpg",
  warface: "warface.jpg",
};

const plural = (n: number) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "аккаунт" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "аккаунта" : "аккаунтов";
};
const counts = new Map<string, Promise<number | null>>();
function countOf(slug: string) {
  let p = counts.get(slug);
  if (!p) {
    p = api<{ total?: number }>(`/accounts/search?category=${encodeURIComponent(slug)}&sort=newest&page=1`)
      .then((r) => (typeof r.total === "number" && r.total > 0 ? r.total : null))
      .catch(() => null);
    counts.set(slug, p);
  }
  return p;
}

function AccCard({ c, wide, onOpen }: { c: Cat; wide?: boolean; onOpen: () => void }) {
  // Animate and count only once the card is on screen.
  const ref = useRef<HTMLButtonElement>(null);
  const [run, setRun] = useState(false);
  const [seen, setSeen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [objOk, setObjOk] = useState(LOOK[c.slug]?.obj !== "-");
  const [photoOk, setPhotoOk] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setRun(true); setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { setRun(e.isIntersecting); if (e.isIntersecting) setSeen(true); }, { rootMargin: "80px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let live = true;
    countOf(c.slug).then((n) => live && setCount(n));
    return () => { live = false; };
  }, [seen, c.slug]);
  const look = lookOf(c.slug);
  const bg = categoryBg(c.slug);
  const tilt = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--px", String((e.clientX - r.left) / r.width - 0.5));
    e.currentTarget.style.setProperty("--py", String((e.clientY - r.top) / r.height - 0.5));
  };
  const untilt = (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.style.setProperty("--px", "0"); e.currentTarget.style.setProperty("--py", "0"); };
  return (
    <button ref={ref} className={`acc-card v3 ${wide ? "wide" : ""} ${run ? "run" : ""} ${CARD_IMG[c.slug] && photoOk ? "has-photo" : ""}`} onClick={onOpen} onPointerMove={tilt} onPointerLeave={untilt}
      style={{ ["--c1" as string]: look.c1, ["--c2" as string]: look.c2 }}>
      {CARD_IMG[c.slug] && photoOk && (
        <span className="ac-photo" aria-hidden="true">
          <img src={`${import.meta.env.BASE_URL}category-cards/${CARD_IMG[c.slug]}`} alt="" decoding="async" onError={() => setPhotoOk(false)} />
        </span>
      )}
      <span className="ac-atmo" aria-hidden="true">
        {bg && <img src={bg.src} style={{ objectPosition: bg.pos }} alt="" decoding="async" loading="lazy" />}
      </span>
      <span className="ac-stage" aria-hidden="true">
        <span className="ac-halo" />
        {objOk
          ? <img className="ac-obj" src={`${import.meta.env.BASE_URL}cat3d/${look.obj}.webp`} alt="" decoding="async" onError={() => setObjOk(false)} />
          : <span className="ac-obj-fallback"><CatScene slug={c.slug} /></span>}
      </span>
      <span className="ac-foot">
        <span className="ac-ic" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M7 8h10a5 5 0 015 5v1a3 3 0 01-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 012 14v-1a5 5 0 015-5zM7 11v3M5.5 12.5h3M16 12h.01M18 13.5h.01" /></svg>
        </span>
        <span className="ac-text">
          <b>{c.title}</b>
          <span>{count !== null ? `${count.toLocaleString("ru-RU")} ${plural(count)}` : TAGLINE[c.slug] ?? "Проверенные аккаунты"}</span>
        </span>
        <span className="ac-go" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
        </span>
      </span>
    </button>
  );
}
