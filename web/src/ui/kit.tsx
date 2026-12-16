import { type ReactNode, useEffect, useRef, useState } from "react";
import { catThumb } from "../categoryBg";
import { hueOf } from "../format";
import { haptic, wa } from "../tg";
import { Holi } from "./HoliLazy";
import type { Emotion } from "../holi/types";

/** Category picture (owner card image, upper part) in place of a letter mark. */
export function CatImg({ slug, fallback }: { slug: string | null | undefined; fallback?: ReactNode }) {
  const [broken, setBroken] = useState(false);
  const src = catThumb(slug);
  if (!src || broken) return <>{fallback ?? null}</>;
  return <img className="cat-img" src={src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />;
}

export function Mark({ mark, image, cat, size = 44 }: { mark: string; image?: string | null; cat?: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const h = hueOf(mark);
  return (
    <div className="mark" style={{ width: size, height: size, ["--h" as string]: h }}>
      {image && !broken ? <img src={image} alt="" loading="lazy" onError={() => setBroken(true)} /> : <CatImg slug={cat} fallback={<span>{mark}</span>} />}
    </div>
  );
}

export function Sheet({ open, onClose, title, children, footer }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    document.body.classList.add("locked");
    return () => { removeEventListener("keydown", onKey); document.body.classList.remove("locked"); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">✕</button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Rows({ n = 6 }: { n?: number }) {
  return (
    <div className="list" aria-busy="true">
      {Array.from({ length: n }, (_, i) => (
        <div className="row skeleton" key={i}>
          <div className="mark sk" />
          <div className="row-main"><div className="sk line w70" /><div className="sk line w40" /></div>
          <div className="sk line w20" />
        </div>
      ))}
    </div>
  );
}

/** Holi's face for a message: upset on errors, curious when a list is empty. */
function moodOf(title: string): Emotion {
  if (/не удалось|недоступ|не найден|ошибк|не получ/i.test(title)) return "sad";
  if (/ничего не нашлось/i.test(title)) return "thinking";
  if (/telegram/i.test(title)) return "happy";
  return "curious";
}

export function Notice({ title, text, action, onAction, mood }: {
  title: string; text?: string; action?: string; onAction?: () => void;
  /** Holi's emotion; false hides him. Guessed from the title by default. */
  mood?: Emotion | false;
}) {
  const m = mood === undefined ? moodOf(title) : mood;
  return (
    <div className={`notice ${m ? "with-holi" : ""}`}>
      {m && <Holi size={92} emotion={m} className="notice-holi" />}
      <p className="notice-title">{title}</p>
      {text && <p className="muted">{text}</p>}
      {action && <button className="btn ghost" onClick={onAction}>{action}</button>}
    </div>
  );
}

export function Copy({ value, label }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); } catch {
          const t = document.createElement("textarea"); t.value = value; document.body.append(t); t.select();
          document.execCommand("copy"); t.remove();
        }
        haptic("light"); setDone(true); setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? "Скопировано" : label ?? "Копировать"}
    </button>
  );
}

let toastSet: ((t: { text: string; kind: "ok" | "err" } | null) => void) | null = null;
export function toast(text: string, kind: "ok" | "err" = "ok") {
  haptic(kind === "ok" ? "success" : "error");
  toastSet?.({ text, kind });
}
export function ToastHost() {
  const [t, setT] = useState<{ text: string; kind: "ok" | "err" } | null>(null);
  const timer = useRef<number>();
  useEffect(() => { toastSet = (v) => { setT(v); clearTimeout(timer.current); timer.current = window.setTimeout(() => setT(null), 3200); }; }, []);
  return t ? (
    <div className={`toast ${t.kind}`} role="status">
      <Holi size={34} emotion={t.kind === "ok" ? "happy" : "sad"} interactive={false} greet={t.kind === "ok" ? "jump" : undefined} key={t.text} />
      <span>{t.text}</span>
    </div>
  ) : null;
}

/** Binds Telegram MainButton (or an in-page fallback when opened in a browser). */
export function useMainButton(opts: { text: string; visible: boolean; disabled?: boolean; progress?: boolean; onClick: () => void }) {
  const cb = useRef(opts.onClick);
  cb.current = opts.onClick;
  useEffect(() => {
    if (!wa) return;
    const b = wa.MainButton;
    const handler = () => cb.current();
    b.onClick(handler);
    return () => { b.offClick(handler); b.hide(); b.hideProgress(); };
  }, []);
  useEffect(() => {
    if (!wa) return;
    const b = wa.MainButton;
    const css = getComputedStyle(document.documentElement);
    b.setParams?.({ color: css.getPropertyValue("--accent").trim(), text_color: css.getPropertyValue("--on-accent").trim() });
    b.setText(opts.text);
    if (opts.visible) b.show(); else b.hide();
    if (opts.disabled) b.disable(); else b.enable();
    if (opts.progress) b.showProgress(false); else b.hideProgress();
  }, [opts.text, opts.visible, opts.disabled, opts.progress]);
  return !wa; // render fallback button?
}

export function useBackButton(onBack: (() => void) | null) {
  const cb = useRef(onBack);
  cb.current = onBack;
  useEffect(() => {
    if (!wa) return;
    const w = wa;
    const handler = () => cb.current?.();
    w.BackButton.onClick(handler);
    return () => w.BackButton.offClick(handler);
  }, []);
  useEffect(() => {
    if (!wa) return;
    if (onBack) wa.BackButton.show(); else wa.BackButton.hide();
  }, [!!onBack]);
}
