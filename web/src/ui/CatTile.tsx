// Category card: the owner's picture (cat.<slug>) when uploaded, otherwise the
// category set in type on its own tone. Shared by Home, Catalog and Accounts.
import { useState } from "react";
import { media } from "../media";
import { toneOf } from "../tone";
import { fmtN, lotsWord } from "../counts";

export type TileSize = "hero" | "wide" | "tall" | "sq";

export function CatTile({ slug, title, sub, count, size = "sq", index, onOpen, slot }: {
  slug: string; title: string; sub?: string; count?: number | null; size?: TileSize; index?: number;
  onOpen: () => void; slot?: string;
}) {
  const src = media(slot ?? `cat.${slug}`);
  const [broken, setBroken] = useState(false);
  const photo = !!src && !broken;
  const [base, hi] = toneOf(slug);
  const word = title.split(/[ ·]/)[0];
  return (
    <button className={`ct ct-${size} ${photo ? "ct-photo" : "ct-type"}`} onClick={onOpen}
      style={{ ["--t0" as string]: base, ["--t1" as string]: hi }}>
      {photo ? (
        <img className="ct-img" src={src!} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : (
        <span className="ct-word" aria-hidden="true">{word}</span>
      )}
      <span className="ct-scrim" aria-hidden="true" />
      {index != null && <span className="ct-idx">{String(index + 1).padStart(2, "0")}</span>}
      <span className="ct-foot">
        <span className="ct-text">
          <b>{title}</b>
          <span>{count != null ? `${fmtN(count)} ${lotsWord(count)}` : sub ?? ""}</span>
        </span>
        <span className="ct-go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" /></svg></span>
      </span>
    </button>
  );
}

/** Thumbnail for a lot or order: seller photo, then the owner's cover, then the tone with a mark. */
export function Thumb({ image, slug, mark, className = "" }: { image?: string | null; slug: string | null; mark: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  const [coverBroken, setCoverBroken] = useState(false);
  const cover = slug ? media(`cover.${slug}`) ?? media(`cat.${slug}`) : null;
  const [base, hi] = toneOf(slug);
  return (
    <span className={`thumb ${className}`} style={{ ["--t0" as string]: base, ["--t1" as string]: hi }}>
      {image && !broken ? <img src={image} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        : cover && !coverBroken ? <img src={cover} alt="" loading="lazy" decoding="async" onError={() => setCoverBroken(true)} />
        : <span className="thumb-mark">{mark}</span>}
    </span>
  );
}

/** Head of a platform's catalog: the owner's picture or the name set large on the tone. */
export function CatHero({ slug, title, total }: { slug: string; title: string; total: number }) {
  const src = media(`cat.${slug}`);
  const [broken, setBroken] = useState(false);
  const photo = !!src && !broken;
  const [base, hi] = toneOf(slug);
  return (
    <div className="band">
      <div className={`chero ${photo ? "ct-photo" : "ct-type"}`} style={{ ["--t0" as string]: base, ["--t1" as string]: hi }}>
        {photo ? <img className="ct-img" src={src!} alt="" decoding="async" onError={() => setBroken(true)} />
          : <span className="ct-word" aria-hidden="true">{title.split(/[ ·]/)[0]}</span>}
        <span className="ct-scrim" aria-hidden="true" />
        <div className="chero-txt">
          <span className="kicker">Аккаунты · проверка перед оплатой</span>
          <h1>{title}</h1>
          <span className="chero-n">{total ? `${fmtN(total)} ${lotsWord(total)} в наличии` : "Данные для входа — сразу после оплаты"}</span>
        </div>
      </div>
    </div>
  );
}
