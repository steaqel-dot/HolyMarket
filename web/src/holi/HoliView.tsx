import { forwardRef, useEffect, useImperativeHandle, useRef, type CSSProperties } from "react";
import type { Holi, HoliOptions } from "./Holi";
import type { Emotion, LookTarget } from "./types";

export interface HoliViewProps extends HoliOptions {
  emotion?: Emotion;
  lookAt?: LookTarget;
  className?: string;
  style?: CSSProperties;
  onReady?: (holi: Holi) => void;
}

/**
 * React wrapper. three.js and the character load lazily, so the rest of the app
 * does not pay for them until Holi is on screen.
 *
 *   const ref = useRef<Holi>(null);
 *   <HoliView ref={ref} emotion="happy" style={{ width: 220, height: 220 }} />
 *   ref.current?.play("wave");
 */
export const HoliView = forwardRef<Holi | null, HoliViewProps>(function HoliView(props, ref) {
  const box = useRef<HTMLDivElement>(null);
  const holi = useRef<Holi | null>(null);
  const { emotion, lookAt, className, style, onReady, ...opts } = props;
  useImperativeHandle(ref, () => holi.current!, []);

  useEffect(() => {
    let alive = true;
    void import("./Holi").then(({ Holi }) => {
      if (!alive || !box.current) return;
      const h = new Holi(box.current, { fallbackSrc: `${import.meta.env.BASE_URL}holi/holi.webp`, ...opts });
      holi.current = h;
      if (emotion) h.setEmotion(emotion, { silent: true });
      if (lookAt) h.lookAt(lookAt);
      onReady?.(h);
    });
    return () => { alive = false; holi.current?.dispose(); holi.current = null; };
    // options are read once; change behaviour through the instance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (emotion) holi.current?.setEmotion(emotion); }, [emotion]);
  useEffect(() => { if (lookAt) holi.current?.lookAt(lookAt); }, [lookAt]);

  return <div ref={box} className={className} style={style} />;
});
