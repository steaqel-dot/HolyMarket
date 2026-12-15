import { useState } from "react";
import type { ListItem } from "../api";
import { cardOnlyBg, categoryBg } from "../categoryBg";
import { gradientOf } from "../format";
import { money } from "../money";

// Local cinematic backgrounds (public/lot-bg/<slug>/<n>.webp) for lots without a seller image.
const LOT_BG_VARIANTS = 4;
const LOT_BG = new Set(["steam", "epicgames", "battlenet", "ea", "uplay", "socialclub", "telegram", "riot", "fortnite", "mihoyo",
  "supercell", "roblox", "minecraft", "world-of-tanks", "wot-blitz", "escape-from-tarkov", "warface"]);
function lotBg(it: ListItem): { src: string; pos?: string; crop?: boolean } | null {
  const own = categoryBg(it.category);
  if (own) return own;
  const card = cardOnlyBg(it.category);
  if (card) return { src: card, crop: true };
  if (!it.category || !LOT_BG.has(it.category)) return null;
  const n = Math.abs(Math.trunc(it.id)) % LOT_BG_VARIANTS;
  return { src: `${import.meta.env.BASE_URL}lot-bg/${it.category}/${n + 1}.webp` };
}

/** Store-style lot card: neon cover, guarantee badge, title, specs, price. */
export function LotCard({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const [bgBroken, setBgBroken] = useState(false);
  const bg = lotBg(it);
  const specs = it.summary.map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ");
  return (
    <button className="lot" onClick={onOpen}>
      <div className="lot-cover" style={{ background: gradientOf(it.category, it.mark) }}>
        {it.image && !broken ? (
          <img src={it.image} alt="" loading="lazy" onError={() => setBroken(true)} />
        ) : bg && !bgBroken ? (
          <>
            <img className={`lot-bg ${bg.crop ? "crop" : ""}`} src={bg.src} style={bg.pos ? { objectPosition: bg.pos } : undefined} alt="" loading="lazy" decoding="async" onError={() => setBgBroken(true)} />
            <span className="lot-fx" />
            <span className="lot-cat">{it.categoryTitle}</span>
          </>
        ) : (
          <span className="lot-mark">{it.mark}</span>
        )}
        {it.guarantee && <span className="lot-badge">✓ {it.guarantee}</span>}
      </div>
      <div className="lot-body">
        <div className="lot-title">{it.title}</div>
        {specs && <div className="lot-sub">{specs}</div>}
        <div className="lot-foot">
          <b className="lot-price">{money(it.price)}</b>
          {it.email && <span className="lot-tag">почта</span>}
        </div>
      </div>
    </button>
  );
}

export function LotSkeletons({ n = 4 }: { n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div className="lot skeleton" key={i} aria-busy="true">
          <div className="lot-cover sk" />
          <div className="lot-body"><div className="sk line w70" /><div className="sk line w40" /></div>
        </div>
      ))}
    </>
  );
}
