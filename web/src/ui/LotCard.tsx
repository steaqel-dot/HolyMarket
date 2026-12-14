import { useState } from "react";
import type { ListItem } from "../api";
import { gradientOf } from "../format";
import { money } from "../money";

/** Store-style lot card: neon cover, guarantee badge, title, specs, price. */
export function LotCard({ it, onOpen }: { it: ListItem; onOpen: () => void }) {
  const [broken, setBroken] = useState(false);
  const specs = it.summary.map((s) => `${s.label.toLowerCase()} ${s.value}`).join(" · ");
  return (
    <button className="lot" onClick={onOpen}>
      <div className="lot-cover" style={{ background: gradientOf(it.category, it.mark) }}>
        {it.image && !broken ? <img src={it.image} alt="" loading="lazy" onError={() => setBroken(true)} /> : <span className="lot-mark">{it.mark}</span>}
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
