import type { ReactNode } from "react";

/**
 * Living backdrop for a category card in "Аккаунты": three layers that drift
 * sideways at different speeds and depths (back: small, blurred, slow; front:
 * large, sharp, faster). Every platform has its own pieces. Avatars are CC0
 * illustrations stored in public/av; nothing here is a real account, and no
 * game's own art is used — all figures and emblems are drawn here.
 */
export function CatScene({ slug }: { slug: string }) {
  const s = SCENES[slug] ?? fallback(slug);
  return (
    <div className="cs" aria-hidden="true" style={{ background: s.bg }}>
      <i className="cs-glow" style={{ background: s.glow }} />
      <Layer depth="back" speed={46}>{s.back}</Layer>
      <Layer depth="mid" speed={34} reverse>{s.mid}</Layer>
      <Layer depth="front" speed={26}>{s.front}</Layer>
      <i className="cs-shade" />
    </div>
  );
}

function Layer({ children, depth, speed, reverse }: { children: ReactNode[]; depth: string; speed: number; reverse?: boolean }) {
  const set = children.length >= 6 ? children : [...children, ...children, ...children].slice(0, Math.max(6, children.length));
  return (
    <div className={`cs-layer ${depth}`}>
      <div className={`cs-track ${reverse ? "rev" : ""}`} style={{ animationDuration: `${speed}s` }}>
        {set.map((c, i) => <span className="cs-cell" key={`a${i}`}>{c}</span>)}
        {set.map((c, i) => <span className="cs-cell" key={`b${i}`}>{c}</span>)}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ pieces
const AV = (set: string, i: number) => `${import.meta.env.BASE_URL}av/${set}-${i}.webp`;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function Ava({ src, size, ring, dot }: { src: string; size: number; ring?: string; dot?: boolean }) {
  return (
    <span className="p-ava" style={{ width: size, height: size, boxShadow: ring ? `0 0 0 2px ${ring}, 0 6px 18px rgba(0,0,0,.35)` : undefined }}>
      <img src={src} alt="" loading="lazy" decoding="async" />
      {dot && <i />}
    </span>
  );
}
function Handle({ src, name, sub, tone }: { src: string; name: string; sub?: string; tone?: string }) {
  return (
    <span className="p-handle" style={tone ? { background: tone } : undefined}>
      <img src={src} alt="" loading="lazy" decoding="async" />
      <span><b>{name}</b>{sub && <em>{sub}</em>}</span>
    </span>
  );
}
function Cover({ title, bg, tag }: { title: string; bg: string; tag?: string }) {
  return <span className="p-cover" style={{ background: bg }}><b>{title}</b>{tag && <em>{tag}</em>}</span>;
}
function Chip({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className="p-chip" style={tone ? { background: tone } : undefined}>{children}</span>;
}
function Icon({ d, bg, size = 46, label }: { d: string; bg: string; size?: number; label?: string }) {
  return (
    <span className="p-icon" style={{ background: bg, width: size, height: size }}>
      <svg viewBox="0 0 24 24"><path d={d} /></svg>
      {label && <em>{label}</em>}
    </span>
  );
}

const D = {
  trophy: "M7 4h10v3a5 5 0 01-10 0V4zM5 5H3v2a3 3 0 003 3M19 5h2v2a3 3 0 01-3 3M12 12v4M8 20h8M9 16h6v4H9z",
  crown: "M3 8l4 4 5-6 5 6 4-4-2 11H5L3 8z",
  gem: "M6 4h12l4 6-10 11L2 10l4-6zM2 10h20M9 4l3 17 3-17",
  star: "M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.2l7.1-.6z",
  shield: "M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z",
  cross: "M12 3v6M12 15v6M3 12h6M15 12h6M12 9a3 3 0 110 6 3 3 0 010-6z",
  medal: "M8 2h8l-2 7h-4L8 2zM12 9a6 6 0 110 12 6 6 0 010-12zM12 12l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z",
  crate: "M3 7l9-4 9 4v10l-9 4-9-4V7zM3 7l9 4 9-4M12 11v10M7.5 5l9 4",
  key: "M14 4a6 6 0 11-4.9 9.5L3 20v-3h2v-2h2v-2l2.1-2.1A6 6 0 0114 4zM16 8h.01",
  ammo: "M7 3h3v4H7zM14 3h3v4h-3zM6 7h5v14H6zM13 7h5v14h-5z",
  chat: "M4 5h16v11H9l-5 4V5zM8 9h8M8 12h5",
  voice: "M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3",
  pad: "M7 8h10a5 5 0 015 5v1a3 3 0 01-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 012 14v-1a5 5 0 015-5zM7 11v3M5.5 12.5h3M16 12h.01M18 13.5h.01",
  bolt: "M13 2L4 14h7l-1 8 9-12h-7l1-8z",
  sword: "M14.5 3H21v6.5L10 20.5 3.5 14 14.5 3zM6 17l-3 3M8 11l5 5",
};

/** An original blocky figure in random-looking outfit colours. */
function Blocky({ skin, shirt, legs, hat }: { skin: string; shirt: string; legs: string; hat?: string }) {
  return (
    <svg className="p-blocky" viewBox="0 0 40 64">
      {hat && <rect x="11" y="0" width="18" height="6" rx="1" fill={hat} />}
      <rect x="12" y="4" width="16" height="15" rx="2" fill={skin} />
      <rect x="16" y="9" width="2.5" height="3" fill="#1f2937" /><rect x="22" y="9" width="2.5" height="3" fill="#1f2937" />
      <path d="M17 15q3 2 6 0" stroke="#1f2937" strokeWidth="1.3" fill="none" />
      <rect x="10" y="20" width="20" height="20" rx="1.5" fill={shirt} />
      <rect x="2" y="20" width="7" height="18" rx="1.5" fill={skin} /><rect x="31" y="20" width="7" height="18" rx="1.5" fill={skin} />
      <rect x="10" y="41" width="9.5" height="21" rx="1.5" fill={legs} /><rect x="20.5" y="41" width="9.5" height="21" rx="1.5" fill={legs} />
    </svg>
  );
}
/** Voxel cube with three shaded faces. */
function Cube({ top, side }: { top: string; side: string }) {
  return (
    <svg className="p-cube" viewBox="0 0 40 44">
      <path d="M20 2L38 11 20 20 2 11z" fill={top} />
      <path d="M2 11l18 9v22L2 33z" fill={side} />
      <path d="M38 11L20 20v22l18-9z" fill={side} opacity="0.7" />
      <path d="M2 11l18 9 18-9" fill="none" stroke="rgba(0,0,0,.25)" />
    </svg>
  );
}
function Tank({ color }: { color: string }) {
  return (
    <svg className="p-tank" viewBox="0 0 80 40">
      <rect x="4" y="24" width="68" height="12" rx="6" fill="#1f2937" />
      {range(6).map((i) => <circle key={i} cx={12 + i * 11} cy="30" r="3.5" fill="#4b5563" />)}
      <path d="M8 24l6-10h48l6 10z" fill={color} />
      <rect x="26" y="6" width="24" height="10" rx="3" fill={color} />
      <rect x="48" y="9" width="30" height="3.5" rx="1.5" fill={color} />
    </svg>
  );
}
function Rank({ name, c1, c2 }: { name: string; c1: string; c2: string }) {
  return (
    <span className="p-rank">
      <svg viewBox="0 0 40 40">
        <defs><linearGradient id={`rk-${name}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient></defs>
        <path d="M20 2l16 10v16L20 38 4 28V12z" fill={`url(#rk-${name})`} />
        <path d="M20 9l9 6v10l-9 6-9-6V15z" fill="rgba(255,255,255,.28)" />
        <path d="M14 22l6-8 6 8-6 4z" fill="#fff" />
      </svg>
      <em>{name}</em>
    </span>
  );
}

// ------------------------------------------------------------ scenes
type Scene = { bg: string; glow: string; back: ReactNode[]; mid: ReactNode[]; front: ReactNode[] };
const COVER = ["linear-gradient(160deg,#1e3a8a,#60a5fa)", "linear-gradient(160deg,#7c2d12,#fb923c)", "linear-gradient(160deg,#14532d,#4ade80)", "linear-gradient(160deg,#4c1d95,#c084fc)", "linear-gradient(160deg,#7f1d1d,#f87171)", "linear-gradient(160deg,#0f766e,#5eead4)"];
const pick = <T,>(a: T[], i: number) => a[i % a.length];
const TG_NAMES = ["@mira_k", "@alex_dev", "@neo_art", "@kate_v", "@dan_ton", "@sasha_ui", "@vlad_ok", "@eva_rose", "@max_nft", "@lina_p"];
const DC_NAMES = ["nova", "pixelfox", "kiro", "luna", "zed", "milo", "rhea", "ash"];

const library = (bg: string, glow: string, titles: string[], avSet: string): Scene => ({
  bg, glow,
  back: range(8).map((i) => <Ava key={i} src={AV(avSet, i)} size={34} />),
  mid: titles.map((t, i) => <Cover key={t} title={t} bg={pick(COVER, i)} />),
  front: [
    <Chip key="a"><Icon d={D.trophy} bg="#f59e0b" size={22} />Достижение</Chip>,
    <Handle key="b" src={AV(avSet, 3)} name="Уровень 42" sub="Профиль" />,
    <Chip key="c"><Icon d={D.star} bg="#8b5cf6" size={22} />Редкое</Chip>,
    <Handle key="d" src={AV(avSet, 6)} name="1 240 часов" sub="В играх" />,
  ],
});

const SCENES: Record<string, Scene> = {
  telegram: {
    bg: "radial-gradient(120% 90% at 80% 0%, #0ea5e9 0%, #075985 45%, #06121f 100%)", glow: "#38bdf8",
    back: range(10).map((i) => <Ava key={i} src={AV(i % 2 ? "notionists" : "lorelei", i)} size={30} />),
    mid: range(8).map((i) => <Handle key={i} src={AV(pick(["peeps", "notionists", "lorelei"], i), (i * 3) % 10)} name={TG_NAMES[i]} sub={i % 3 === 0 ? "в сети" : i % 3 === 1 ? "Premium" : "был(а) недавно"} />),
    front: range(8).map((i) => <Ava key={i} src={AV(pick(["lorelei", "peeps", "notionists"], i), (i * 5 + 1) % 10)} size={i % 2 ? 50 : 40} ring={i % 3 === 0 ? "#38bdf8" : undefined} dot={i % 3 === 0} />),
  },
  riot: {
    bg: "radial-gradient(120% 90% at 85% 10%, #fb7185 0%, #be123c 40%, #1a0508 100%)", glow: "#ff4655",
    back: range(8).map((i) => <Icon key={i} d={pick([D.cross, D.sword, D.bolt], i)} bg="rgba(255,255,255,.14)" size={32} />),
    mid: [["Radiant", "#fde68a", "#f59e0b"], ["Immortal", "#fda4af", "#be123c"], ["Ascendant", "#6ee7b7", "#059669"], ["Diamond", "#c4b5fd", "#7c3aed"], ["Platinum", "#a5f3fc", "#0891b2"], ["Gold", "#fde047", "#ca8a04"]].map(([n, a, b]) => <Rank key={n} name={n} c1={a} c2={b} />),
    front: [
      <Handle key="a" src={AV("lorelei", 1)} name="ACE" sub="5 убийств" tone="rgba(255,70,85,.35)" />,
      <Chip key="b">VP 5 350</Chip>,
      <Handle key="c" src={AV("lorelei", 4)} name="Clutch 1v3" sub="Ранкед" tone="rgba(255,70,85,.35)" />,
      <Chip key="d">Prime-коллекция</Chip>,
      <Handle key="e" src={AV("lorelei", 7)} name="LoL · Diamond" sub="140 чемпионов" tone="rgba(255,70,85,.35)" />,
    ],
  },
  steam: library("radial-gradient(120% 90% at 80% 0%, #2a75bb 0%, #1b2838 55%, #0b1018 100%)", "#66c0f4",
    ["CS2", "Dota 2", "Rust", "GTA V", "PUBG", "Elden Ring", "RDR 2", "Apex"], "pixel"),
  epicgames: library("radial-gradient(120% 90% at 80% 0%, #475569 0%, #111827 55%, #050608 100%)", "#e5e7eb",
    ["Fortnite", "Rocket League", "Fall Guys", "Alan Wake 2", "Hogwarts Legacy"], "notionists"),
  battlenet: library("radial-gradient(120% 90% at 80% 0%, #0ea5e9 0%, #0c4a6e 50%, #05101a 100%)", "#38bdf8",
    ["Overwatch 2", "Diablo IV", "WoW", "Hearthstone", "CoD"], "peeps"),
  ea: library("radial-gradient(120% 90% at 80% 0%, #f97316 0%, #7f1d1d 55%, #120505 100%)", "#fb923c",
    ["EA FC", "Apex", "Battlefield", "The Sims 4", "NFS"], "notionists"),
  uplay: library("radial-gradient(120% 90% at 80% 0%, #6366f1 0%, #1e1b4b 55%, #07061a 100%)", "#818cf8",
    ["Rainbow Six", "Far Cry", "Assassin's Creed", "The Crew", "Anno"], "peeps"),
  socialclub: library("radial-gradient(120% 90% at 80% 0%, #eab308 0%, #422006 55%, #0d0702 100%)", "#facc15",
    ["GTA V", "GTA Online", "RDR 2", "Max Payne 3"], "pixel"),
  fortnite: {
    bg: "radial-gradient(120% 90% at 80% 0%, #a855f7 0%, #4c1d95 50%, #0d0620 100%)", glow: "#c084fc",
    back: range(8).map((i) => <Icon key={i} d={D.bolt} bg="rgba(253,224,71,.18)" size={30} />),
    mid: range(8).map((i) => (
      <span key={i} className="p-skin" style={{ background: pick(["linear-gradient(160deg,#b45309,#fbbf24)", "linear-gradient(160deg,#6b21a8,#c084fc)", "linear-gradient(160deg,#1e40af,#60a5fa)", "linear-gradient(160deg,#166534,#4ade80)"], i) }}>
        <img src={AV("lorelei", (i * 3 + 2) % 12)} alt="" loading="lazy" decoding="async" />
        <em>{pick(["Легендарный", "Эпический", "Редкий", "Необычный"], i)}</em>
      </span>
    )),
    front: [<Chip key="a">V-Bucks 13 500</Chip>, <Chip key="b">Боевой пропуск</Chip>, <Chip key="c">120 скинов</Chip>, <Chip key="d">Уровень 210</Chip>],
  },
  mihoyo: {
    bg: "radial-gradient(120% 90% at 80% 0%, #fbbf24 0%, #92400e 50%, #140a02 100%)", glow: "#fde68a",
    back: range(10).map((i) => <Icon key={i} d={D.star} bg="rgba(255,255,255,.12)" size={26} />),
    mid: range(8).map((i) => <Ava key={i} src={AV("lorelei", i)} size={i % 2 ? 52 : 44} ring={i % 2 ? "#fde68a" : "#c4b5fd"} />),
    front: [<Chip key="a">5★ ×12</Chip>, <Chip key="b">AR 60</Chip>, <Chip key="c">Star Rail · 70</Chip>, <Chip key="d">ZZZ · S-ранг</Chip>],
  },
  supercell: {
    bg: "radial-gradient(120% 90% at 80% 0%, #f59e0b 0%, #1d4ed8 45%, #050d24 100%)", glow: "#fde68a",
    back: range(8).map((i) => <Icon key={i} d={pick([D.gem, D.crown], i)} bg="rgba(255,255,255,.14)" size={30} />),
    mid: range(8).map((i) => <Ava key={i} src={AV("bot", i)} size={46} ring={pick(["#fbbf24", "#60a5fa", "#f472b6"], i)} />),
    front: [<Chip key="a"><Icon d={D.trophy} bg="#f59e0b" size={22} />35 000</Chip>, <Chip key="b"><Icon d={D.crown} bg="#eab308" size={22} />Король 14</Chip>, <Chip key="c"><Icon d={D.gem} bg="#a855f7" size={22} />Гемы 2 400</Chip>, <Chip key="d">Ратуша 16</Chip>],
  },
  roblox: {
    bg: "radial-gradient(120% 90% at 80% 0%, #94a3b8 0%, #334155 50%, #0b1120 100%)", glow: "#e2e8f0",
    back: range(8).map((i) => <Cube key={i} top={pick(["#4ade80", "#f87171", "#60a5fa", "#facc15"], i)} side={pick(["#15803d", "#b91c1c", "#1d4ed8", "#a16207"], i)} />),
    mid: range(8).map((i) => (
      <Blocky key={i} skin={pick(["#fcd34d", "#f5c6a5", "#d4a373", "#8d5524"], i)} shirt={pick(["#3b82f6", "#ef4444", "#10b981", "#a855f7", "#f97316"], i)} legs={pick(["#1e3a8a", "#111827", "#14532d", "#4b5563"], i)} hat={i % 3 === 0 ? "#111827" : undefined} />
    )),
    front: [<Chip key="a">Robux 4 500</Chip>, <Chip key="b">Лимитки</Chip>, <Chip key="c">Аккаунт 2014</Chip>, <Chip key="d">Premium</Chip>],
  },
  minecraft: {
    bg: "radial-gradient(120% 90% at 80% 0%, #4ade80 0%, #14532d 50%, #04110a 100%)", glow: "#86efac",
    back: range(8).map((i) => <Cube key={i} top="#6b7280" side="#374151" />),
    mid: range(8).map((i) => pick([<Cube key={i} top="#4ade80" side="#7c4a1e" />, <Cube key={i} top="#67e8f9" side="#475569" />, <Cube key={i} top="#a16207" side="#713f12" />], i)),
    front: range(6).map((i) => <Ava key={i} src={AV("pixel", i + 4)} size={42} />),
  },
  "world-of-tanks": {
    bg: "radial-gradient(120% 90% at 80% 0%, #a3a35a 0%, #3f3f1f 50%, #0c0c06 100%)", glow: "#d9f99d",
    back: range(6).map((i) => <Icon key={i} d={D.medal} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(6).map((i) => <Tank key={i} color={pick(["#65a30d", "#78716c", "#a16207"], i)} />),
    front: [<Chip key="a">Премиум-танки</Chip>, <Chip key="b">Золото 25 000</Chip>, <Chip key="c">X уровень</Chip>, <Chip key="d">Медали</Chip>],
  },
  "wot-blitz": {
    bg: "radial-gradient(120% 90% at 80% 0%, #f59e0b 0%, #57340b 50%, #0f0803 100%)", glow: "#fcd34d",
    back: range(6).map((i) => <Icon key={i} d={D.medal} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(6).map((i) => <Tank key={i} color={pick(["#ca8a04", "#57534e", "#4d7c0f"], i)} />),
    front: [<Chip key="a">Blitz · X уровень</Chip>, <Chip key="b">Золото</Chip>, <Chip key="c">Коллекционные</Chip>],
  },
  "escape-from-tarkov": {
    bg: "radial-gradient(120% 90% at 80% 0%, #78716c 0%, #292524 50%, #0a0908 100%)", glow: "#d6d3d1",
    back: range(8).map((i) => <Icon key={i} d={D.ammo} bg="rgba(255,255,255,.1)" size={30} />),
    mid: range(8).map((i) => <Icon key={i} d={pick([D.crate, D.key, D.ammo, D.shield], i)} bg={pick(["#57534e", "#713f12", "#3f3f46", "#365314"], i)} size={50} label={pick(["Ящик", "Ключ", "Патроны", "Броня"], i)} />),
    front: [<Chip key="a">Edge of Darkness</Chip>, <Chip key="b">Рубли 30 млн</Chip>, <Chip key="c">Уровень 52</Chip>],
  },
  warface: {
    bg: "radial-gradient(120% 90% at 80% 0%, #f97316 0%, #44403c 50%, #0c0a09 100%)", glow: "#fdba74",
    back: range(8).map((i) => <Icon key={i} d={D.cross} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(6).map((i) => <Handle key={i} src={AV("peeps", i)} name={pick(["Штурмовик", "Медик", "Инженер", "Снайпер"], i)} sub={`Ранг ${80 - i * 7}`} />),
    front: [<Chip key="a">Донат-оружие</Chip>, <Chip key="b">Кредиты</Chip>, <Chip key="c">Ранг 90</Chip>],
  },
  discord: {
    bg: "radial-gradient(120% 90% at 80% 0%, #818cf8 0%, #3730a3 50%, #0b0a24 100%)", glow: "#a5b4fc",
    back: range(8).map((i) => <Icon key={i} d={pick([D.chat, D.voice], i)} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Handle key={i} src={AV("notionists", i)} name={DC_NAMES[i]} sub={pick(["онлайн", "в голосовом", "не беспокоить"], i)} />),
    front: range(8).map((i) => <Ava key={i} src={AV("lorelei", (i + 4) % 12)} size={i % 2 ? 48 : 38} ring={i % 2 ? "#818cf8" : undefined} dot={i % 3 === 0} />),
  },
};

function fallback(slug: string): Scene {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return library(`radial-gradient(120% 90% at 80% 0%, hsl(${h} 70% 50%) 0%, hsl(${h} 60% 18%) 55%, #07080c 100%)`, `hsl(${h} 90% 70%)`,
    ["Аккаунт", "Полный доступ", "Родная почта", "Гарантия"], "notionists");
}
