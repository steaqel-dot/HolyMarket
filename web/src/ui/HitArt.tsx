import { useEffect, useState, type ReactNode } from "react";
import { api, type ListItem } from "../api";
import type { RentItem } from "../rent";
import { gradientOf } from "../format";
import { CatImg } from "./kit";
import { money } from "../money";

/**
 * Backdrop of the "hit of the week" card: a marketplace conveyor. Three rows
 * drift sideways at different speeds and directions: themed tags, the real
 * lots of the category (cover, title, price) and themed tiles. Rows are pure
 * HTML moved with one CSS transform each, and loop seamlessly because every
 * row holds its set twice.
 */
export function HitArt({ slug, mark, items }: { slug: string; mark: string; items: ListItem[] | null }) {
  const t = THEMES[slug] ?? generic(mark, slug);
  // Only lots of this very platform, never another category's.
  const lots = (items ?? []).filter((it) => it.category === slug).slice(0, 10);
  const tags = t.tags.map((x) => <span key={x} className="cv-tag"><i style={{ background: t.dot }} />{x}</span>);
  const lotChips = lots.length
    ? lots.map((it) => <LotChip key={it.id} it={it} />)
    : t.tags.map((x, i) => <span key={x} className="cv-lot ghost"><span className="cv-thumb" style={{ background: t.tile(i).bg }}>{t.tile(i).body}</span><span className="cv-lt"><b>{x}</b><span>{mark}</span></span></span>);
  const tiles = Array.from({ length: 8 }, (_, i) => {
    const x = t.tile(i);
    return <span key={i} className="cv-tile" style={{ background: x.bg }}>{x.body}{x.label && <em>{x.label}</em>}</span>;
  });
  // Telegram also gets a row of collectible gifts (NFT) from the rent catalog.
  const gifts = useGifts(slug === "telegram");
  return (
    <div className="cv" aria-hidden="true" style={{ background: t.bg ?? gradientOf(slug, mark) }}>
      <div className="cv-wall">
        <Row speed={34} cls="cv-tiles">{tiles}</Row>
        {slug === "telegram" && <Row speed={40} cls="cv-nfts">{nftTiles(gifts)}</Row>}
        <Row speed={42} reverse cls="cv-lots">{lotChips}</Row>
        <Row speed={30} cls="cv-tags">{tags}</Row>
        <Row speed={48} reverse cls="cv-lots">{[...lotChips.slice(2), ...lotChips.slice(0, 2)]}</Row>
      </div>
      <div className="cv-shade" />
    </div>
  );
}

let giftsPromise: Promise<RentItem[]> | null = null;
function useGifts(on: boolean): RentItem[] | null {
  const [g, setG] = useState<RentItem[] | null>(null);
  useEffect(() => {
    if (!on) return;
    giftsPromise ??= api<{ items: RentItem[] }>("/rent/catalog?category=gifts&sort=price_per_day")
      .then((r) => r.items.filter((x) => x.image).slice(0, 12))
      .catch(() => { giftsPromise = null; return []; });
    let live = true;
    giftsPromise.then((x) => live && setG(x));
    return () => { live = false; };
  }, [on]);
  return g;
}

const NFT_BG = ["linear-gradient(160deg,#0f766e,#5eead4)", "linear-gradient(160deg,#9d174d,#f9a8d4)", "linear-gradient(160deg,#1e3a8a,#93c5fd)", "linear-gradient(160deg,#854d0e,#fde047)", "linear-gradient(160deg,#5b21b6,#c4b5fd)"];
const GIFT_SVG = <svg viewBox="0 0 24 24"><path d="M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-1.5-3-5-4-5-1.5S10 7 12 7zM12 7c1.5-3 5-4 5-1.5S14 7 12 7z" /></svg>;

/** Collectible gift tiles: real gift pictures when the rent catalog has them. */
function nftTiles(gifts: RentItem[] | null) {
  if (gifts && gifts.length) {
    return gifts.map((g, i) => (
      <span key={g.id} className="cv-nft" style={{ background: pick(NFT_BG, i) }}>
        <img src={g.image!} alt="" loading="lazy" />
        <em>{g.name}</em>
      </span>
    ));
  }
  return Array.from({ length: 8 }, (_, i) => (
    <span key={i} className="cv-nft" style={{ background: pick(NFT_BG, i) }}>{GIFT_SVG}<em>Подарок NFT</em></span>
  ));
}

function Row({ children, speed, reverse, cls }: { children: ReactNode[]; speed: number; reverse?: boolean; cls: string }) {
  // Repeat short sets so one half is always wider than the card.
  const set = children.length >= 6 ? children : [...children, ...children, ...children].slice(0, Math.max(6, children.length));
  return (
    <div className={`cv-row ${cls}`}>
      <div className={`cv-track ${reverse ? "rev" : ""}`} style={{ animationDuration: `${speed}s` }}>
        {set.map((c, i) => <span className="cv-cell" key={`a${i}`}>{c}</span>)}
        {set.map((c, i) => <span className="cv-cell" key={`b${i}`}>{c}</span>)}
      </div>
    </div>
  );
}

function LotChip({ it }: { it: ListItem }) {
  const [broken, setBroken] = useState(false);
  const sub = [money(it.price), it.summary[0] && `${it.summary[0].label.toLowerCase()} ${it.summary[0].value}`].filter(Boolean).join(" · ");
  return (
    <span className="cv-lot">
      <span className="cv-thumb" style={{ background: gradientOf(it.category, it.mark) }}>
        {it.image && !broken ? <img src={it.image} alt="" loading="lazy" onError={() => setBroken(true)} /> : <CatImg slug={it.category} fallback={it.mark} />}
      </span>
      <span className="cv-lt"><b>{it.title}</b><span>{sub}</span></span>
    </span>
  );
}

type Tile = { bg: string; body: ReactNode; label?: string };
type Theme = { bg?: string; dot: string; tags: string[]; tile: (i: number) => Tile };

const pick = <T,>(a: T[], i: number) => a[i % a.length];

const SVG = {
  trophy: <svg viewBox="0 0 24 24"><path d="M7 4h10v3a5 5 0 01-10 0V4zM5 5H3v2a3 3 0 003 3M19 5h2v2a3 3 0 01-3 3M12 12v4M8 20h8M9 16h6v4H9z" /></svg>,
  crown: <svg viewBox="0 0 24 24"><path d="M3 8l4 4 5-6 5 6 4-4-2 11H5L3 8z" /></svg>,
  gem: <svg viewBox="0 0 24 24"><path d="M6 4h12l4 6-10 11L2 10l4-6zM2 10h20M9 4l3 17 3-17" /></svg>,
  star: <svg viewBox="0 0 24 24"><path d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.2l7.1-.6z" /></svg>,
  person: <svg viewBox="0 0 24 24"><path d="M12 3a4 4 0 110 8 4 4 0 010-8zM4 21c1-5 4-8 8-8s7 3 8 8" /></svg>,
  shield: <svg viewBox="0 0 24 24"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" /></svg>,
  pad: <svg viewBox="0 0 24 24"><path d="M7 8h10a5 5 0 015 5v1a3 3 0 01-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 012 14v-1a5 5 0 015-5zM7 11v3M5.5 12.5h3M16 12h.01M18 13.5h.01" /></svg>,
};

const AV = ["#8b5cf6", "#a855f7", "#22c55e", "#0ea5e9", "#ec4899", "#eab308", "#14b8a6", "#6366f1"];

const THEMES: Record<string, Theme> = {
  steam: {
    bg: "linear-gradient(135deg,#0b1a2c,#1b4f84 55%,#3d8fd6)", dot: "#66c0f4",
    tags: ["Уровень Steam 42", "CS2 Prime", "Инвентарь $120", "Steam Guard", "Родная почта", "1 200 часов", "Значки 38", "Без VAC"],
    tile: (i) => ({
      bg: pick(["linear-gradient(160deg,#1e3a8a,#3b82f6)", "linear-gradient(160deg,#4c1d95,#8b5cf6)", "linear-gradient(160deg,#14532d,#22c55e)", "linear-gradient(160deg,#4c1d95,#a855f7)", "linear-gradient(160deg,#7f1d1d,#ef4444)"], i),
      body: SVG.pad, label: pick(["CS2", "Dota 2", "Rust", "GTA V", "PUBG", "Elden Ring", "RDR 2", "Apex"], i),
    }),
  },
  telegram: {
    bg: "linear-gradient(135deg,#06324a,#0284c7 55%,#38bdf8)", dot: "#7dd3fc",
    tags: ["Telegram Premium", "Аккаунт 2016 г.", "Stars 2 500", "Сессия tdata", "Короткий @username", "Номер +888", "Канал 10k", "2FA"],
    tile: (i) => ({
      bg: `linear-gradient(140deg, ${pick(AV, i)}, ${pick(AV, i + 3)})`,
      body: <b className="cv-ava">{pick(["A", "M", "K", "D", "S", "N", "V", "E"], i)}</b>,
      label: pick(["@alex", "@mira", "@kdev", "@dan", "@sky", "@neo", "@vlad", "@eva"], i),
    }),
  },
  fortnite: {
    bg: "linear-gradient(135deg,#1e0b4b,#6d28d9 55%,#c084fc)", dot: "#fde047",
    tags: ["V-Bucks 13 500", "Black Knight", "Renegade Raider", "Боевой пропуск", "Save the World", "Уровень 210", "120 скинов", "Эмоции 64"],
    tile: (i) => ({
      bg: pick(["linear-gradient(160deg,#854d0e,#fde047)", "linear-gradient(160deg,#6b21a8,#c084fc)", "linear-gradient(160deg,#1e40af,#60a5fa)", "linear-gradient(160deg,#166534,#4ade80)"], i),
      body: SVG.person, label: pick(["Легенд.", "Эпич.", "Редкий", "Необычн."], i),
    }),
  },
  riot: {
    bg: "linear-gradient(135deg,#2a0710,#be123c 55%,#fb7185)", dot: "#fecdd3",
    tags: ["Radiant", "Immortal 3", "VP 5 350", "Ascendant 2", "LoL · Diamond", "Prime Vandal", "Все агенты", "Чистая история"],
    tile: (i) => ({
      bg: pick(["linear-gradient(160deg,#fde68a,#eab308)", "linear-gradient(160deg,#9f1239,#f43f5e)", "linear-gradient(160deg,#065f46,#34d399)", "linear-gradient(160deg,#1e3a8a,#60a5fa)", "linear-gradient(160deg,#4c1d95,#a78bfa)"], i),
      body: SVG.shield, label: pick(["Radiant", "Immortal", "Ascendant", "Diamond", "Platinum"], i),
    }),
  },
  supercell: {
    bg: "linear-gradient(135deg,#0f2a6b,#1d4ed8 55%,#eab308)", dot: "#fde68a",
    tags: ["Brawl Stars", "35 000 кубков", "Clash Royale", "Король 14", "Clash of Clans", "Ратуша 16", "Все бойцы", "Supercell ID"],
    tile: (i) => ({
      bg: pick(["linear-gradient(160deg,#854d0e,#fde047)", "linear-gradient(160deg,#1e3a8a,#60a5fa)", "linear-gradient(160deg,#7e22ce,#e879f9)"], i),
      body: pick([SVG.trophy, SVG.crown, SVG.gem], i), label: pick(["Кубки", "Корона", "Гемы"], i),
    }),
  },
  mihoyo: {
    bg: "linear-gradient(135deg,#2b1404,#854d0e 55%,#fde047)", dot: "#fef3c7",
    tags: ["Genshin · AR 60", "Honkai: Star Rail", "Zenless Zone Zero", "5★ персонажи ×12", "Примогемы 24 000", "Сигнатурное оружие", "Все регионы"],
    tile: (i) => ({
      bg: pick(["linear-gradient(160deg,#854d0e,#fde68a)", "linear-gradient(160deg,#6d28d9,#c4b5fd)", "linear-gradient(160deg,#0e7490,#67e8f9)"], i),
      body: SVG.star, label: pick(["5★", "4★", "5★"], i),
    }),
  },
};

function generic(mark: string, slug: string): Theme {
  return {
    dot: "#fff",
    tags: ["Гарантия", "Родная почта", "Выдача сразу", "Проверенный лот", "Полный доступ", "Смена данных"],
    tile: (i) => ({ bg: `rgba(255,255,255,${0.1 + (i % 3) * 0.05})`, body: <CatImg slug={slug} fallback={<b className="cv-ava">{mark}</b>} /> }),
  };
}

