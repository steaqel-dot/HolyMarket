// Category worlds: each platform is its own small place with depth — a sky
// or a room, a far layer drifting slowly and blurred, a near layer moving the
// other way. Everything here is original drawing and plain text: game names,
// ranks and currencies appear as labels; no characters, logos or game art.
// When the owner uploads a background for the platform (admin «Картинки»,
// slot cat.<slug>), it replaces the drawn world.
import { useState, type CSSProperties, type ReactNode } from "react";
import { categoryBg } from "../categoryBg";
import { CatScene } from "./CatScene";

const WORLDS: Record<string, () => ReactNode> = {
  steam: SteamRoom,
  telegram: TelegramSky,
  fortnite: Island,
  riot: Arena,
  mihoyo: Celestial,
  supercell: Meadow,
};

export function hasWorld(slug: string) { return slug in WORLDS; }

export function WorldScene({ slug }: { slug: string }) {
  const full = categoryBg(slug);
  const [fullOk, setFullOk] = useState(true);
  const draw = WORLDS[slug];
  if (full && fullOk) {
    return (
      <div className={`ws ws-${slug} ws-photo`} data-motion aria-hidden="true">
        <img className="ws-full" src={full.src} style={{ objectPosition: full.pos }} alt="" decoding="async" onError={() => setFullOk(false)} />
        <i className="ws-shade" />
      </div>
    );
  }
  if (!draw) return <CatScene slug={slug} />;
  return (
    <div className={`ws ws-${slug}`} data-motion aria-hidden="true">
      {draw()}
      <i className="ws-shade" />
    </div>
  );
}

/** A seamless lane: the set twice, moved by one transform. */
function Lane({ children, speed, reverse, cls, style }: { children: ReactNode[]; speed: number; reverse?: boolean; cls: string; style?: CSSProperties }) {
  return (
    <div className={`ws-lane ${cls}`} style={style}>
      <div className={`ws-track ${reverse ? "rev" : ""}`} style={{ animationDuration: `${speed}s` }}>
        {children}{children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ Steam: a game room at night
const GAMES: [string, string][] = [
  ["CS2", "linear-gradient(160deg,#1f2937,#64748b)"], ["Dota 2", "linear-gradient(160deg,#450a0a,#b91c1c)"],
  ["Rust", "linear-gradient(160deg,#3f3f46,#a8a29e)"], ["PUBG", "linear-gradient(160deg,#422006,#ca8a04)"],
  ["Elden Ring", "linear-gradient(160deg,#1c1917,#a16207)"], ["GTA V", "linear-gradient(160deg,#14532d,#4ade80)"],
  ["Apex", "linear-gradient(160deg,#7f1d1d,#f87171)"], ["RDR 2", "linear-gradient(160deg,#450a0a,#991b1b)"],
];
const RARITY = ["#4b69ff", "#8847ff", "#d32ce6", "#eb4b4b", "#e4ae39"];
const ITEMS = ["AK-47", "AWP", "Нож ★", "Перчатки ★", "M4A1-S", "Аркана", "Immortal", "Desert Eagle"];
function SteamRoom() {
  return (
    <>
      <i className="ws-sky" />
      <i className="ws-monitor" />
      <i className="ws-floor" />
      <Lane cls="far" speed={70}>{GAMES.map(([t, bg]) => <span key={t} className="ws-cover" style={{ background: bg }}><b>{t}</b></span>)}</Lane>
      <Lane cls="mid" speed={46} reverse>{GAMES.slice(2).concat(GAMES.slice(0, 2)).map(([t, bg]) => <span key={t} className="ws-cover big" style={{ background: bg }}><b>{t}</b><em>В библиотеке</em></span>)}</Lane>
      <Lane cls="near" speed={34}>{ITEMS.map((t, i) => <span key={t} className="ws-item" style={{ ["--r" as string]: RARITY[i % RARITY.length] }}><i /><b>{t}</b></span>)}</Lane>
      <Lane cls="tags" speed={40} reverse>{["2 400 ч в CS2", "Prime", "Dota 2 · 4 500 MMR", "230 игр", "Steam 14 лет", "Инвентарь $1 200"].map((t) => <span key={t} className="ws-tag">{t}</span>)}</Lane>
    </>
  );
}

// ------------------------------------------------------------ Telegram: a sky full of accounts
const PEOPLE: [string, string, string][] = [
  ["АМ", "@night_owl", "linear-gradient(160deg,#f472b6,#be185d)"], ["МК", "@maks.dev", "linear-gradient(160deg,#60a5fa,#1d4ed8)"],
  ["ЛС", "@lisa_art", "linear-gradient(160deg,#34d399,#047857)"], ["ДВ", "@old_2015", "linear-gradient(160deg,#a78bfa,#6d28d9)"],
  ["ВФ", "@vika.ph", "linear-gradient(160deg,#fde047,#ca8a04)"], ["СК", "@sasha88", "linear-gradient(160deg,#22d3ee,#0e7490)"],
  ["ТШ", "@tg_shop", "linear-gradient(160deg,#f87171,#b91c1c)"], ["ИР", "@ira.music", "linear-gradient(160deg,#c084fc,#7e22ce)"],
];
const PLANE = <svg viewBox="0 0 24 24"><path d="M21 4L3 11l6 2 2 6 3-4 5 4 2-15zM9 13l9-6-7 8" /></svg>;
function TelegramSky() {
  const id = (i: number) => `ID ${(5_120_000_000 + i * 73_418_291).toString().slice(0, 10)}`;
  return (
    <>
      <i className="ws-sky" />
      <i className="ws-sun" />
      <span className="ws-clouds">{[0, 1, 2, 3].map((i) => <i key={i} className={`c${i}`} />)}</span>
      <span className="ws-planes">{[0, 1, 2].map((i) => <i key={i} className={`p${i}`}>{PLANE}</i>)}</span>
      <Lane cls="far" speed={64}>{PEOPLE.map(([a, n, bg]) => <span key={n} className="ws-ava" style={{ background: bg }}>{a}</span>)}</Lane>
      <Lane cls="mid" speed={44} reverse>{PEOPLE.slice(3).concat(PEOPLE.slice(0, 3)).map(([a, n, bg], i) => (
        <span key={n} className="ws-user"><i style={{ background: bg }}>{a}</i><span><b>{n}</b><em>{id(i)}</em></span></span>
      ))}</Lane>
      <Lane cls="near" speed={32}>{PEOPLE.map(([a, n, bg], i) => (
        <span key={n} className="ws-user"><i style={{ background: bg }}>{a}</i><span><b>{n}</b><em>{i % 3 === 0 ? "Premium ★" : i % 3 === 1 ? "аккаунт 2016" : id(i + 4)}</em></span></span>
      ))}</Lane>
    </>
  );
}

// ------------------------------------------------------------ Fortnite: a floating island under a storm
function Island() {
  return (
    <>
      <i className="ws-sky" />
      <i className="ws-storm" />
      <span className="ws-clouds">{[0, 1, 2].map((i) => <i key={i} className={`c${i}`} />)}</span>
      <svg className="ws-island" viewBox="0 0 320 200" aria-hidden="true">
        <defs>
          <linearGradient id="isl-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#86efac" /><stop offset="1" stopColor="#16a34a" /></linearGradient>
          <linearGradient id="isl-r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6d28d9" /><stop offset="1" stopColor="#1e1036" stopOpacity="0" /></linearGradient>
        </defs>
        <path d="M20 78 C60 58 120 52 170 56 C220 52 280 60 304 78 C280 120 236 150 196 176 C176 190 150 192 132 176 C96 150 52 120 20 78Z" fill="url(#isl-r)" />
        <path d="M14 80 C70 56 250 50 308 80 C280 92 40 94 14 80Z" fill="url(#isl-g)" />
        <circle cx="86" cy="60" r="16" fill="#22c55e" /><rect x="84" y="66" width="4" height="14" fill="#3f2a56" />
        <circle cx="238" cy="58" r="20" fill="#16a34a" /><rect x="236" y="66" width="4" height="16" fill="#3f2a56" />
        <rect x="140" y="46" width="44" height="28" rx="3" fill="#e9d5ff" /><path d="M134 48 L162 30 L190 48Z" fill="#a78bfa" />
        <rect x="156" y="58" width="12" height="16" fill="#4c1d95" />
      </svg>
      <span className="ws-drops">{[0, 1, 2].map((i) => <i key={i} className={`d${i}`}><b /></i>)}</span>
      <Lane cls="near" speed={36}>{["V-Bucks 13 500", "Боевой пропуск", "Легендарный", "120 скинов", "Эпический", "Редкий"].map((t, i) => <span key={t} className={`ws-tag r${i % 3}`}>{t}</span>)}</Lane>
    </>
  );
}

// ------------------------------------------------------------ Valorant / LoL: a red arena
const RANKS: [string, string, string][] = [
  ["Radiant", "#fef3c7", "#eab308"], ["Immortal", "#fecdd3", "#be123c"], ["Ascendant", "#bbf7d0", "#15803d"],
  ["Diamond", "#e9d5ff", "#7c3aed"], ["Platinum", "#cffafe", "#0e7490"], ["Gold", "#fef9c3", "#a16207"],
];
function Arena() {
  return (
    <>
      <i className="ws-sky" />
      <i className="ws-beam b0" /><i className="ws-beam b1" />
      <svg className="ws-walls" viewBox="0 0 400 220" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 40 L120 70 L120 170 L0 220Z" fill="rgba(255,255,255,.05)" />
        <path d="M400 30 L280 66 L280 168 L400 220Z" fill="rgba(255,255,255,.07)" />
        <path d="M150 80 L250 80 L250 150 L150 150Z" fill="rgba(0,0,0,.25)" stroke="rgba(255,70,85,.5)" />
      </svg>
      <i className="ws-floor" />
      <Lane cls="mid" speed={42}>{RANKS.map(([n, a, b]) => (
        <span key={n} className="ws-rank" style={{ ["--a" as string]: a, ["--b" as string]: b }}><i /><b>{n}</b></span>
      ))}</Lane>
      <Lane cls="near" speed={30} reverse>{["VP 5 350", "ACE", "Clutch 1v3", "Immortal 2", "40 скинов", "Radiant", "LoL · Diamond"].map((t, i) => <span key={t} className={`ws-tag ${i % 2 ? "" : "hot"}`}>{t}</span>)}</Lane>
      <i className="ws-cross" />
    </>
  );
}

// ------------------------------------------------------------ Genshin / Star Rail / ZZZ: a starry sky
function Celestial() {
  return (
    <>
      <i className="ws-sky" />
      <svg className="ws-const" viewBox="0 0 300 160" aria-hidden="true">
        <path d="M20 120 L70 80 L120 96 L170 40 L230 64 L280 24" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="1" />
        {[[20, 120], [70, 80], [120, 96], [170, 40], [230, 64], [280, 24]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 2 ? 2.4 : 3.2} fill="#fff" />)}
      </svg>
      <span className="ws-ring">{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ ["--k" as string]: i }} />)}</span>
      <span className="ws-orbs">{["#f87171", "#60a5fa", "#a3e635", "#c084fc", "#67e8f9", "#fde047", "#f0abfc"].map((c, i) => <i key={c} className={`o${i}`} style={{ ["--c" as string]: c }} />)}</span>
      <Lane cls="near" speed={36}>{["5★ ×12", "AR 60", "Star Rail · 70", "ZZZ · S-ранг", "Сигнатурное оружие", "C2"].map((t) => <span key={t} className="ws-tag">{t}</span>)}</Lane>
    </>
  );
}

// ------------------------------------------------------------ Supercell: bright cartoon meadow
const CUP = <svg viewBox="0 0 24 24"><path d="M7 4h10v4a5 5 0 01-10 0V4zM7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4M12 13v4M8 20h8" /></svg>;
const GEM = <svg viewBox="0 0 24 24"><path d="M6 4h12l3 5-9 11L3 9l3-5zM3 9h18M9 4l3 16 3-16" /></svg>;
const CROWN = <svg viewBox="0 0 24 24"><path d="M3 8l4 4 5-7 5 7 4-4-2 11H5L3 8z" /></svg>;
function Meadow() {
  return (
    <>
      <i className="ws-sky" />
      <span className="ws-clouds">{[0, 1, 2].map((i) => <i key={i} className={`c${i}`} />)}</span>
      <svg className="ws-hills" viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 70 C80 30 140 40 200 64 C260 88 330 40 400 56 L400 120 L0 120Z" fill="#22c55e" />
        <path d="M0 92 C90 70 170 82 240 96 C310 108 360 86 400 90 L400 120 L0 120Z" fill="#15803d" />
      </svg>
      <Lane cls="mid" speed={40}>{[CUP, GEM, CROWN, CUP, GEM, CROWN].map((ic, i) => <span key={i} className={`ws-toy t${i % 3}`}>{ic}</span>)}</Lane>
      <Lane cls="near" speed={30} reverse>{["35 000 кубков", "Король 14", "Гемы 2 400", "Ратуша 15", "Мастер-лига", "Brawl Pass"].map((t) => <span key={t} className="ws-tag">{t}</span>)}</Lane>
    </>
  );
}
