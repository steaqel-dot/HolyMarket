import { useState } from "react";
import type { ListItem } from "../api";
import { lotBg } from "../categoryBg";
import { gradientOf } from "../format";
import { money } from "../money";
import { FavButton } from "./FavButton";

/** Store-style lot card: neon cover, guarantee badge, title, specs, price. */
export function LotCard({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const [bgBroken, setBgBroken] = useState(false);
  const bg = lotBg(it.category, it.id);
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
          </>
        ) : (
          <span className="lot-mark">{it.mark}</span>
        )}
        {it.guarantee && <span className="lot-badge">Гарантия {it.guarantee}</span>}
        <FavButton it={it} className="fav-cover" />
      </div>
      <div className="lot-body">
        {it.categoryTitle && <span className="lot-cat">{it.categoryTitle}</span>}
        <div className="lot-title">{it.title}</div>
        {specs && <div className="lot-sub">{specs}</div>}
        <div className="lot-foot">
          <b className="lot-price">{money(it.price)}</b>
          {it.email ? <span className="lot-tag">+ почта</span> : <span className="lot-go" aria-hidden="true">→</span>}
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
