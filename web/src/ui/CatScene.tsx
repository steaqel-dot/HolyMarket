import { useState, type ReactNode } from "react";
import { categoryBg } from "../categoryBg";

/**
 * Living backdrop for a category card in "Аккаунты". The card shows the
 * platform's own art when a file is placed at public/cat/<slug>.webp
 * (owner-supplied, licensed art); otherwise only the drawn scene below.
 * Scenes are three layers drifting at different speeds and depths, made of
 * interface pieces, emblems and objects — no people, faces or fake profiles.
 */
export function CatScene({ slug }: { slug: string }) {
  const s = SCENES[slug] ?? fallback(slug);
  const [art, setArt] = useState<"wait" | "ok" | "none">("wait");
  const full = categoryBg(slug);
  const [fullOk, setFullOk] = useState(true);
  if (full && fullOk) {
    // Full-bleed owner background with a slow drift instead of the drawn scene.
    return (
      <div className="cs has-full" aria-hidden="true" style={{ background: s.bg }}>
        <img className="cs-full" src={full.src} style={{ objectPosition: full.pos }} alt="" decoding="async" onError={() => setFullOk(false)} />
        <i className="cs-glow" style={{ background: s.glow }} />
        <i className="cs-shade" />
      </div>
    );
  }
  return (
    <div className={`cs ${art === "ok" ? "has-art" : ""}`} aria-hidden="true" style={{ background: s.bg }}>
      <i className="cs-glow" style={{ background: s.glow }} />
      <Motion s={s} />
      {art !== "none" && (
        <img className="cs-art" src={`${import.meta.env.BASE_URL}cat/${slug}.webp`} alt="" decoding="async"
          onLoad={() => setArt("ok")} onError={() => setArt("none")} />
      )}
      <i className="cs-shade" />
    </div>
  );
}

/** How a scene moves: sideways lanes, a tilted wall, a chat feed, an orbit, falling drops or a bobbing row. */
function Motion({ s }: { s: Scene }) {
  const m = s.motion ?? "drift";
  if (m === "tilt") return (
    <div className="cs-tilt">
      <Layer depth="back" speed={40}>{s.back}</Layer>
      <Layer depth="mid" speed={30} reverse>{s.mid}</Layer>
      <Layer depth="front" speed={24}>{s.front}</Layer>
    </div>
  );
  if (m === "chat") return (
    <>
      <div className="cs-fly">{s.back.slice(0, 4).map((c, i) => <span key={i} style={{ ["--i" as string]: i }}>{c}</span>)}</div>
      <div className="cs-feed"><VTrack speed={20}>{interleave(s.mid, s.front)}</VTrack></div>
    </>
  );
  if (m === "orbit") return (
    <>
      <Layer depth="back" speed={50}>{s.back}</Layer>
      <div className="cs-orbit">
        <Ring r={78} speed={26}>{s.mid}</Ring>
        <Ring r={40} speed={18} reverse>{s.back.slice(0, 4)}</Ring>
        <span className="cs-core" />
      </div>
      <Layer depth="front" speed={26}>{s.front}</Layer>
    </>
  );
  if (m === "fall") return (
    <>
      <Layer depth="back" speed={46}>{s.back}</Layer>
      <div className="cs-cols">
        {[0, 1, 2, 3].map((c) => (
          <div key={c} className="cs-col" style={{ ["--d" as string]: `${-c * 2.3}s` }}>
            <VTrack speed={[9, 13, 10, 15][c]} down>{rotate(s.mid, c)}</VTrack>
          </div>
        ))}
      </div>
      <Layer depth="front" speed={26}>{s.front}</Layer>
    </>
  );
  if (m === "bob") return (
    <>
      <Layer depth="back" speed={46}>{s.back}</Layer>
      <div className="cs-bob">{s.mid.slice(0, 5).map((c, i) => <span key={i} style={{ ["--i" as string]: i }}>{c}</span>)}</div>
      <Layer depth="front" speed={26}>{s.front}</Layer>
    </>
  );
  return (
    <>
      <Layer depth="back" speed={46}>{s.back}</Layer>
      <Layer depth="mid" speed={34} reverse>{s.mid}</Layer>
      <Layer depth="front" speed={26}>{s.front}</Layer>
    </>
  );
}
const rotate = <T,>(a: T[], n: number) => [...a.slice(n % a.length), ...a.slice(0, n % a.length)];
const interleave = (a: ReactNode[], b: ReactNode[]) => a.flatMap((x, i) => (b[i] ? [x, b[i]] : [x]));

function VTrack({ children, speed, down }: { children: ReactNode[]; speed: number; down?: boolean }) {
  return (
    <div className={`cs-vtrack ${down ? "down" : ""}`} style={{ animationDuration: `${speed}s` }}>
      {children.map((c, i) => <span className="cs-vcell" key={`a${i}`}>{c}</span>)}
      {children.map((c, i) => <span className="cs-vcell" key={`b${i}`}>{c}</span>)}
    </div>
  );
}
function Ring({ children, r, speed, reverse }: { children: ReactNode[]; r: number; speed: number; reverse?: boolean }) {
  return (
    <div className={`cs-ring ${reverse ? "rev" : ""}`} style={{ animationDuration: `${speed}s` }}>
      {children.map((c, i) => (
        <span key={i} className="cs-rcell" style={{ transform: `rotate(${(360 / children.length) * i}deg) translateX(${r}px)` }}>{c}</span>
      ))}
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
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const pick = <T,>(a: T[], i: number) => a[i % a.length];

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
/** Chat bubble with text lines (no names, no faces). */
function Bubble({ out, w, tick }: { out?: boolean; w: number; tick?: boolean }) {
  return (
    <span className={`p-bubble ${out ? "out" : ""}`} style={{ width: w }}>
      <i style={{ width: "88%" }} /><i style={{ width: "56%" }} />
      {tick && <em>✓✓</em>}
    </span>
  );
}
/** Rarity card: a framed gem/star on a rarity gradient. */
function Rarity({ name, bg, d }: { name: string; bg: string; d: string }) {
  return (
    <span className="p-rarity" style={{ background: bg }}>
      <svg viewBox="0 0 24 24"><path d={d} /></svg>
      <em>{name}</em>
    </span>
  );
}
/** Glowing elemental orb. */
function Orb({ c, size = 40 }: { c: string; size?: number }) {
  return <span className="p-orb" style={{ width: size, height: size, background: `radial-gradient(circle at 35% 30%, #fff, ${c} 45%, transparent 72%)`, boxShadow: `0 0 22px ${c}` }} />;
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
  plane: "M2 11l19-8-5 18-4-7-10-3zM12 14l9-11",
  check: "M4 12l4 4 8-8M10 16l8-8",
  pick: "M4 20l9-9M14 4c3 0 6 3 6 6l-3-1-4-4-1-3zM11 7l6 6",
  storm: "M5 15a5 5 0 01.5-10 6 6 0 0111.3 2A4 4 0 0117 15H5zM11 15l-2 4h4l-2 4",
  sword: "M14.5 3H21v6.5L10 20.5 3.5 14 14.5 3zM6 17l-3 3M8 11l5 5",
};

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
type Scene = { bg: string; glow: string; motion?: "drift" | "tilt" | "chat" | "orbit" | "fall" | "bob"; back: ReactNode[]; mid: ReactNode[]; front: ReactNode[] };
const COVER = ["linear-gradient(160deg,#1e3a8a,#60a5fa)", "linear-gradient(160deg,#4c1d95,#a78bfa)", "linear-gradient(160deg,#14532d,#4ade80)", "linear-gradient(160deg,#4c1d95,#c084fc)", "linear-gradient(160deg,#7f1d1d,#f87171)", "linear-gradient(160deg,#0f766e,#5eead4)"];
const RARITY: [string, string][] = [["Легендарный", "linear-gradient(160deg,#854d0e,#fde047)"], ["Эпический", "linear-gradient(160deg,#6b21a8,#c084fc)"], ["Редкий", "linear-gradient(160deg,#1e40af,#60a5fa)"], ["Необычный", "linear-gradient(160deg,#166534,#4ade80)"]];

const library = (bg: string, glow: string, titles: string[]): Scene => ({
  bg, glow, motion: "tilt",
  back: range(8).map((i) => <Icon key={i} d={pick([D.pad, D.trophy, D.star], i)} bg="rgba(255,255,255,.1)" size={30} />),
  mid: titles.map((t, i) => <Cover key={t} title={t} bg={pick(COVER, i)} />),
  front: [
    <Chip key="a"><Icon d={D.trophy} bg="#eab308" size={22} />Достижения</Chip>,
    <Chip key="b"><Icon d={D.medal} bg="#0ea5e9" size={22} />Уровень 42</Chip>,
    <Chip key="c"><Icon d={D.star} bg="#8b5cf6" size={22} />Редкое</Chip>,
    <Chip key="d"><Icon d={D.pad} bg="#10b981" size={22} />1 240 часов</Chip>,
  ],
});

const SCENES: Record<string, Scene> = {
  telegram: {
    bg: "radial-gradient(120% 90% at 80% 0%, #0ea5e9 0%, #075985 45%, #06121f 100%)", glow: "#38bdf8", motion: "chat",
    back: range(8).map((i) => <Icon key={i} d={D.plane} bg="rgba(255,255,255,.12)" size={pick([26, 34, 30], i)} />),
    mid: range(8).map((i) => <Bubble key={i} out={i % 2 === 1} w={pick([96, 128, 84, 112], i)} tick={i % 2 === 1} />),
    front: [
      <Chip key="a" tone="linear-gradient(90deg,#7c3aed,#ec4899)"><Icon d={D.star} bg="rgba(255,255,255,.25)" size={22} />Premium</Chip>,
      <Chip key="b"><Icon d={D.star} bg="#eab308" size={22} />Stars 2 500</Chip>,
      <Chip key="c"><Icon d={D.check} bg="#0ea5e9" size={22} />Аккаунт 2016</Chip>,
      <Chip key="d"><Icon d={D.shield} bg="#10b981" size={22} />2FA</Chip>,
      <Chip key="e"><Icon d={D.chat} bg="#2563eb" size={22} />Канал 10k</Chip>,
    ],
  },
  riot: {
    bg: "radial-gradient(120% 90% at 85% 10%, #fb7185 0%, #be123c 40%, #1a0508 100%)", glow: "#ff4655", motion: "tilt",
    back: range(8).map((i) => <Icon key={i} d={pick([D.cross, D.sword, D.bolt], i)} bg="rgba(255,255,255,.14)" size={32} />),
    mid: [["Radiant", "#fde68a", "#eab308"], ["Immortal", "#fda4af", "#be123c"], ["Ascendant", "#6ee7b7", "#059669"], ["Diamond", "#c4b5fd", "#7c3aed"], ["Platinum", "#a5f3fc", "#0891b2"], ["Gold", "#fde047", "#ca8a04"]].map(([n, a, b]) => <Rank key={n} name={n} c1={a} c2={b} />),
    front: [
      <Chip key="a" tone="rgba(255,70,85,.35)"><Icon d={D.cross} bg="#ff4655" size={22} />ACE</Chip>,
      <Chip key="b">VP 5 350</Chip>,
      <Chip key="c" tone="rgba(255,70,85,.35)"><Icon d={D.sword} bg="#ff4655" size={22} />Clutch 1v3</Chip>,
      <Chip key="d">Prime-коллекция</Chip>,
      <Chip key="e" tone="rgba(255,70,85,.35)"><Icon d={D.medal} bg="#ff4655" size={22} />LoL · Diamond</Chip>,
    ],
  },
  steam: library("radial-gradient(120% 90% at 80% 0%, #2a75bb 0%, #1b2838 55%, #0b1018 100%)", "#66c0f4",
    ["CS2", "Dota 2", "Rust", "GTA V", "PUBG", "Elden Ring", "RDR 2", "Apex"]),
  epicgames: library("radial-gradient(120% 90% at 80% 0%, #475569 0%, #111827 55%, #050608 100%)", "#e5e7eb",
    ["Fortnite", "Rocket League", "Fall Guys", "Alan Wake 2", "Hogwarts Legacy"]),
  battlenet: library("radial-gradient(120% 90% at 80% 0%, #0ea5e9 0%, #0c4a6e 50%, #05101a 100%)", "#38bdf8",
    ["Overwatch 2", "Diablo IV", "WoW", "Hearthstone", "CoD"]),
  ea: library("radial-gradient(120% 90% at 80% 0%, #8b5cf6 0%, #7f1d1d 55%, #120505 100%)", "#a78bfa",
    ["EA FC", "Apex", "Battlefield", "The Sims 4", "NFS"]),
  uplay: library("radial-gradient(120% 90% at 80% 0%, #6366f1 0%, #1e1b4b 55%, #07061a 100%)", "#818cf8",
    ["Rainbow Six", "Far Cry", "Assassin's Creed", "The Crew", "Anno"]),
  socialclub: library("radial-gradient(120% 90% at 80% 0%, #eab308 0%, #422006 55%, #0d0702 100%)", "#facc15",
    ["GTA V", "GTA Online", "RDR 2", "Max Payne 3"]),
  fortnite: {
    bg: "radial-gradient(120% 90% at 80% 0%, #a855f7 0%, #4c1d95 50%, #0d0620 100%)", glow: "#c084fc", motion: "fall",
    back: range(8).map((i) => <Icon key={i} d={pick([D.bolt, D.storm], i)} bg="rgba(253,224,71,.16)" size={30} />),
    mid: range(8).map((i) => <Rarity key={i} name={RARITY[i % 4][0]} bg={RARITY[i % 4][1]} d={pick([D.star, D.gem, D.bolt, D.crown], i)} />),
    front: [<Chip key="a"><Icon d={D.gem} bg="#3b82f6" size={22} />V-Bucks 13 500</Chip>, <Chip key="b"><Icon d={D.star} bg="#a855f7" size={22} />Боевой пропуск</Chip>, <Chip key="c"><Icon d={D.crate} bg="#eab308" size={22} />120 скинов</Chip>, <Chip key="d">Уровень 210</Chip>],
  },
  mihoyo: {
    bg: "radial-gradient(120% 90% at 80% 0%, #fde047 0%, #713f12 50%, #140a02 100%)", glow: "#fde68a", motion: "orbit",
    back: range(10).map((i) => <Icon key={i} d={D.star} bg="rgba(255,255,255,.12)" size={26} />),
    mid: range(7).map((i) => <Orb key={i} c={pick(["#f87171", "#60a5fa", "#a3e635", "#c084fc", "#67e8f9", "#fde047", "#f0abfc"], i)} size={i % 2 ? 48 : 40} />),
    front: [<Chip key="a"><Icon d={D.star} bg="#eab308" size={22} />5★ ×12</Chip>, <Chip key="b">AR 60</Chip>, <Chip key="c">Star Rail · 70</Chip>, <Chip key="d">ZZZ · S-ранг</Chip>],
  },
  supercell: {
    bg: "radial-gradient(120% 90% at 80% 0%, #eab308 0%, #1d4ed8 45%, #050d24 100%)", glow: "#fde68a", motion: "bob",
    back: range(8).map((i) => <Icon key={i} d={pick([D.gem, D.crown], i)} bg="rgba(255,255,255,.14)" size={30} />),
    mid: range(8).map((i) => <Icon key={i} d={pick([D.trophy, D.crown, D.gem, D.shield], i)} bg={pick(["linear-gradient(160deg,#eab308,#854d0e)", "linear-gradient(160deg,#facc15,#a16207)", "linear-gradient(160deg,#c084fc,#7e22ce)", "linear-gradient(160deg,#60a5fa,#1d4ed8)"], i)} size={52} />),
    front: [<Chip key="a"><Icon d={D.trophy} bg="#eab308" size={22} />35 000</Chip>, <Chip key="b"><Icon d={D.crown} bg="#eab308" size={22} />Король 14</Chip>, <Chip key="c"><Icon d={D.gem} bg="#a855f7" size={22} />Гемы 2 400</Chip>, <Chip key="d">Ратуша 16</Chip>],
  },
  roblox: {
    bg: "radial-gradient(120% 90% at 80% 0%, #94a3b8 0%, #334155 50%, #0b1120 100%)", glow: "#e2e8f0", motion: "bob",
    back: range(8).map((i) => <Cube key={i} top="#94a3b8" side="#475569" />),
    mid: range(8).map((i) => <Cube key={i} top={pick(["#4ade80", "#f87171", "#60a5fa", "#facc15"], i)} side={pick(["#15803d", "#b91c1c", "#1d4ed8", "#a16207"], i)} />),
    front: [<Chip key="a"><Icon d={D.gem} bg="#16a34a" size={22} />Robux 4 500</Chip>, <Chip key="b"><Icon d={D.crown} bg="#eab308" size={22} />Лимитки</Chip>, <Chip key="c">Аккаунт 2014</Chip>, <Chip key="d">Premium</Chip>],
  },
  minecraft: {
    bg: "radial-gradient(120% 90% at 80% 0%, #4ade80 0%, #14532d 50%, #04110a 100%)", glow: "#86efac", motion: "bob",
    back: range(8).map((i) => <Cube key={i} top="#6b7280" side="#374151" />),
    mid: range(8).map((i) => pick([<Cube key={i} top="#4ade80" side="#7c4a1e" />, <Cube key={i} top="#67e8f9" side="#475569" />, <Cube key={i} top="#a16207" side="#713f12" />], i)),
    front: [<Chip key="a"><Icon d={D.pick} bg="#0891b2" size={22} />Java + Bedrock</Chip>, <Chip key="b">Лицензия</Chip>, <Chip key="c"><Icon d={D.shield} bg="#16a34a" size={22} />Смена ника</Chip>],
  },
  "world-of-tanks": {
    bg: "radial-gradient(120% 90% at 80% 0%, #a3a35a 0%, #3f3f1f 50%, #0c0c06 100%)", glow: "#d9f99d",
    back: range(6).map((i) => <Icon key={i} d={D.medal} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(6).map((i) => <Tank key={i} color={pick(["#65a30d", "#78716c", "#a16207"], i)} />),
    front: [<Chip key="a">Премиум-танки</Chip>, <Chip key="b">Золото 25 000</Chip>, <Chip key="c">X уровень</Chip>, <Chip key="d">Медали</Chip>],
  },
  "wot-blitz": {
    bg: "radial-gradient(120% 90% at 80% 0%, #eab308 0%, #57340b 50%, #0f0803 100%)", glow: "#fcd34d",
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
    bg: "radial-gradient(120% 90% at 80% 0%, #8b5cf6 0%, #44403c 50%, #0c0a09 100%)", glow: "#c4b5fd", motion: "tilt",
    back: range(8).map((i) => <Icon key={i} d={D.cross} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Icon key={i} d={pick([D.cross, D.shield, D.ammo, D.medal], i)} bg={pick(["#5b21b6", "#57534e", "#3f3f46", "#78350f"], i)} size={50} label={pick(["Штурмовик", "Медик", "Инженер", "Снайпер"], i)} />),
    front: [<Chip key="a">Донат-оружие</Chip>, <Chip key="b">Кредиты</Chip>, <Chip key="c">Ранг 90</Chip>],
  },
  discord: {
    bg: "radial-gradient(120% 90% at 80% 0%, #818cf8 0%, #3730a3 50%, #0b0a24 100%)", glow: "#a5b4fc", motion: "chat",
    back: range(8).map((i) => <Icon key={i} d={pick([D.chat, D.voice], i)} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Bubble key={i} out={i % 2 === 1} w={pick([100, 124, 88], i)} />),
    front: [<Chip key="a"><Icon d={D.star} bg="#ec4899" size={22} />Nitro</Chip>, <Chip key="b"><Icon d={D.voice} bg="#22c55e" size={22} />Голосовой</Chip>, <Chip key="c"><Icon d={D.medal} bg="#6366f1" size={22} />Значки</Chip>],
  },
  tiktok: {
    bg: "radial-gradient(110% 80% at 85% 0%, #22d3ee 0%, transparent 55%), radial-gradient(110% 90% at 10% 100%, #f43f5e 0%, transparent 55%), #0b0b12", glow: "#67e8f9", motion: "tilt",
    back: range(8).map((i) => <Icon key={i} d={pick([D.star, D.bolt], i)} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Chip key={i} tone={pick(["rgba(34,211,238,.28)", "rgba(244,63,94,.3)"], i)}>{pick(["+12K подписчиков", "♥ 240K", "Видео 85", "Эфиры", "Монеты 1 200", "Галочка"], i)}</Chip>),
    front: [<Chip key="a"><Icon d={D.check} bg="#22d3ee" size={22} />Подтверждён</Chip>, <Chip key="b"><Icon d={D.star} bg="#f43f5e" size={22} />Подписчики</Chip>],
  },
  chatgpt: {
    bg: "radial-gradient(120% 90% at 80% 0%, #10b981 0%, #065f46 45%, #04130e 100%)", glow: "#6ee7b7", motion: "chat",
    back: range(8).map((i) => <Icon key={i} d={pick([D.bolt, D.star], i)} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Bubble key={i} out={i % 2 === 1} w={pick([110, 84, 128, 96], i)} />),
    front: [<Chip key="a"><Icon d={D.star} bg="#10b981" size={22} />Plus</Chip>, <Chip key="b"><Icon d={D.bolt} bg="#0ea5e9" size={22} />Pro</Chip>, <Chip key="c"><Icon d={D.check} bg="#22c55e" size={22} />Автопродление</Chip>],
  },
  gifts: {
    bg: "radial-gradient(120% 90% at 85% 0%, #eab308 0%, #5b21b6 50%, #1a0b05 100%)", glow: "#fcd34d", motion: "tilt",
    back: range(8).map((i) => <Icon key={i} d={pick([D.gem, D.star], i)} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Chip key={i} tone="rgba(255,255,255,.16)">{pick(["Музыка · 12 мес", "Кино · 3 мес", "Premium", "Семейная", "Годовая"], i)}</Chip>),
    front: [<Chip key="a"><Icon d={D.check} bg="#eab308" size={22} />Оплачено</Chip>, <Chip key="b"><Icon d={D.star} bg="#7c3aed" size={22} />Подписка</Chip>],
  },
  vpn: {
    bg: "radial-gradient(120% 90% at 80% 0%, #14b8a6 0%, #134e4a 50%, #031312 100%)", glow: "#5eead4", motion: "drift",
    back: range(8).map((i) => <Icon key={i} d={D.shield} bg="rgba(255,255,255,.12)" size={30} />),
    mid: range(8).map((i) => <Chip key={i} tone="rgba(255,255,255,.14)">{pick(["🇩🇪 Германия", "🇳🇱 Нидерланды", "🇺🇸 США", "🇫🇮 Финляндия", "🇯🇵 Япония"], i)}</Chip>),
    front: [<Chip key="a"><Icon d={D.shield} bg="#14b8a6" size={22} />Защищено</Chip>, <Chip key="b"><Icon d={D.bolt} bg="#0ea5e9" size={22} />Без лимита</Chip>],
  },
  instagram: {
    bg: "radial-gradient(110% 90% at 90% 0%, #eab308 0%, transparent 50%), radial-gradient(120% 100% at 0% 100%, #7c3aed 0%, transparent 60%), linear-gradient(160deg, #be185d, #3b0764)", glow: "#f9a8d4", motion: "drift",
    back: range(8).map((i) => <Icon key={i} d={pick([D.star, D.gem], i)} bg="rgba(255,255,255,.14)" size={30} />),
    mid: range(8).map((i) => <Chip key={i} tone="rgba(255,255,255,.16)">{pick(["Подписчики 25K", "Публикации 340", "Старый аккаунт", "Родная почта"], i)}</Chip>),
    front: [<Chip key="a"><Icon d={D.check} bg="#db2777" size={22} />С номером</Chip>, <Chip key="b"><Icon d={D.shield} bg="#7c3aed" size={22} />2FA</Chip>],
  },
};

function fallback(slug: string): Scene {
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return library(`radial-gradient(120% 90% at 80% 0%, hsl(${h} 70% 50%) 0%, hsl(${h} 60% 18%) 55%, #07080c 100%)`, `hsl(${h} 90% 70%)`,
    ["Аккаунт", "Полный доступ", "Родная почта", "Гарантия"]);
}
