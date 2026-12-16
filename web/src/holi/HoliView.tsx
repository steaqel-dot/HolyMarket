import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type CSSProperties } from "react";
import { Holi, type HoliOptions } from "./Holi";
import type { StateName } from "./types";
import "./holi.css";

export interface HoliViewProps extends HoliOptions {
  className?: string;
  style?: CSSProperties;
  /** Square size in px (or any CSS length). Defaults to filling the parent. */
  size?: number | string;
  state?: StateName;
  onReady?: (h: Holi) => void;
}

/** React wrapper. The character itself is framework-free (see Holi.ts). */
export const HoliView = forwardRef<Holi | null, HoliViewProps>(function HoliView(
  { className, style, size, emotion, state, onReady, ...opts }, ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const [holi, setHoli] = useState<Holi | null>(null);
  useImperativeHandle(ref, () => holi as Holi, [holi]);

  useEffect(() => {
    const h = new Holi(box.current!, { ...opts, emotion });
    setHoli(h);
    onReady?.(h);
    return () => h.destroy();
    // options are read once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (holi && emotion && holi.emotion !== emotion) holi.setEmotion(emotion); }, [holi, emotion]);
  useEffect(() => { if (holi && state) holi.setState(state); }, [holi, state]);

  const s = size === undefined ? undefined : typeof size === "number" ? `${size}px` : size;
  return <div ref={box} className={`holi-box ${className ?? ""}`} style={{ width: s, height: s, ...style }} />;
});
