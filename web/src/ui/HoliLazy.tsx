// Holi inside the store: the mascot module loads on first use, so screens
// without him stay as light as before. While it loads, an empty box of the
// same size holds the layout.
import { lazy, Suspense } from "react";
import type { HoliViewProps } from "../holi/HoliView";
import type { AnimationName } from "../holi/types";

const View = lazy(() => import("../holi/HoliView").then((m) => ({ default: m.HoliView })));

export function Holi({ size = 64, greet, className, ...rest }: Omit<HoliViewProps, "onReady"> & {
  size?: number;
  /** One gesture when he appears (e.g. "hello", "jump"). */
  greet?: AnimationName;
}) {
  const box = { width: size, height: size };
  return (
    <span className={`holi-slot ${className ?? ""}`} style={box} aria-hidden="true">
      <Suspense fallback={null}>
        <View size={size} interactive idle {...rest}
          onReady={greet ? (h) => setTimeout(() => h.playAnimation(greet), 380) : undefined} />
      </Suspense>
    </span>
  );
}
