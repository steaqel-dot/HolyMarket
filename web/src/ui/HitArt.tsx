import { gradientOf } from "../format";

/**
 * Animated, themed backdrop for the "hit of the week" card: each platform gets
 * its own little scene (paper planes for Telegram, steam and a gamepad for
 * Steam, a storm for Fortnite…). Pure SVG + CSS, no brand logos.
 */
export function HitArt({ slug, mark }: { slug: string; mark: string }) {
  const Scene = SCENES[slug];
  return (
    <div className="hs-wrap" aria-hidden="true">
      {Scene ? <Scene /> : <Generic slug={slug} mark={mark} />}
    </div>
  );
}

const box = { viewBox: "0 0 360 280", preserveAspectRatio: "xMidYMid slice", className: "hs" } as const;

function Bg({ id, stops }: { id: string; stops: string[] }) {
  return (
    <>
      <defs>
        <linearGradient id={`hg-${id}`} x1="0" y1="0" x2="1" y2="1">
          {stops.map((c, i) => <stop key={c} offset={i / (stops.length - 1)} stopColor={c} />)}
        </linearGradient>
        <radialGradient id={`hl-${id}`} cx="0.85" cy="0.1" r="0.7">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="360" height="280" fill={`url(#hg-${id})`} />
      <rect width="360" height="280" fill={`url(#hl-${id})`} />
    </>
  );
}

const SCENES: Record<string, () => JSX.Element> = {
  steam: () => (
    <svg {...box}>
      <Bg id="steam" stops={["#0b1a2c", "#1b4f84", "#3d8fd6"]} />
      <g className="spin slow" opacity="0.16" fill="none" stroke="#fff" strokeWidth="10">
        <circle cx="300" cy="70" r="46" />
        {Array.from({ length: 8 }, (_, i) => <rect key={i} x="292" y="10" width="16" height="18" rx="3" fill="#fff" stroke="none" transform={`rotate(${i * 45} 300 70)`} />)}
      </g>
      <g opacity="0.22" fill="#fff">
        <path d="M196 168c14-10 38-12 58-6 8 3 14 3 22 0 20-6 44-4 58 6 18 13 26 56 14 74-8 12-24 10-34-2l-14-18h-56l-14 18c-10 12-26 14-34 2-12-18-4-61 14-74z" />
      </g>
      <g fill="#0b1a2c" opacity="0.55">
        <rect x="222" y="190" width="28" height="8" rx="3" /><rect x="232" y="180" width="8" height="28" rx="3" />
        <circle cx="300" cy="186" r="6" /><circle cx="314" cy="200" r="6" />
      </g>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} className={`drift d${i}`} fill="#fff" opacity="0.18">
          <circle cx={70 + i * 62} cy="250" r="20" /><circle cx={88 + i * 62} cy="238" r="16" /><circle cx={56 + i * 62} cy="240" r="13" />
        </g>
      ))}
    </svg>
  ),
  telegram: () => (
    <svg {...box}>
      <Bg id="tg" stops={["#06324a", "#0284c7", "#38bdf8"]} />
      <path d="M-20 230 C 80 150, 160 250, 260 150 S 380 60, 400 40" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="2" strokeDasharray="6 9" className="dash" />
      <g className="fly">
        <path d="M0 0 L46 -18 L30 22 L20 8 Z" fill="#fff" opacity="0.92" />
        <path d="M20 8 L46 -18 L14 4 Z" fill="#cfe9fb" />
      </g>
      <g className="fly f2" opacity="0.6">
        <path d="M0 0 L30 -12 L20 14 L13 5 Z" fill="#fff" />
      </g>
      <g className="bob" opacity="0.3" fill="#fff">
        <rect x="220" y="196" width="92" height="34" rx="17" />
        <path d="M300 226 l14 12 -2-16z" />
      </g>
      <g className="bob b2" opacity="0.22" fill="#fff">
        <rect x="248" y="150" width="70" height="28" rx="14" />
      </g>
    </svg>
  ),
  fortnite: () => (
    <svg {...box}>
      <Bg id="fn" stops={["#1e0b4b", "#6d28d9", "#c084fc"]} />
      <circle className="spin" cx="290" cy="150" r="120" fill="none" stroke="#e9d5ff" strokeOpacity="0.35" strokeWidth="3" strokeDasharray="14 10" />
      <circle cx="290" cy="150" r="96" fill="#a855f7" fillOpacity="0.18" />
      <path className="flash" d="M262 64 l-24 52 h22 l-16 46 42-62 h-22 l18-36z" fill="#fde047" />
      <path className="flash f2" d="M322 120 l-14 30 h13 l-9 26 24-36 h-13 l10-20z" fill="#fde047" opacity="0.8" />
      {[[214, 210, 26], [320, 230, 18], [186, 150, 14]].map(([x, y, s], i) => (
        <g key={i} className={`bob b${i}`}><rect x={x} y={y} width={s} height={s} rx="4" fill="#fff" opacity="0.22" transform={`rotate(18 ${x} ${y})`} /></g>
      ))}
    </svg>
  ),
  riot: () => (
    <svg {...box}>
      <Bg id="rt" stops={["#2a0710", "#be123c", "#fb7185"]} />
      <g opacity="0.2" fill="#fff">
        <path d="M180 0 L250 0 L170 280 L100 280 Z" />
        <path d="M300 0 L330 0 L250 280 L220 280 Z" />
      </g>
      <g className="spin slow" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="3">
        <circle cx="285" cy="150" r="50" />
        <path d="M285 86v32M285 182v32M221 150h32M317 150h32" />
      </g>
      <circle cx="285" cy="150" r="5" fill="#fff" className="flash" />
      {[[200, 60, 0], [240, 230, 1], [330, 40, 2]].map(([x, y, i]) => (
        <path key={i} className={`bob b${i}`} d={`M${x} ${y} l18 -10 l-6 26 z`} fill="#fff" opacity="0.35" />
      ))}
    </svg>
  ),
  mihoyo: () => (
    <svg {...box}>
      <Bg id="hy" stops={["#2b1404", "#b45309", "#fbbf24"]} />
      <path d="M200 60 L250 110 L300 80 L330 150 L270 210" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="1.5" />
      {[[200, 60], [250, 110], [300, 80], [330, 150], [270, 210]].map(([x, y], i) => (
        <circle key={i} className={`twinkle t${i % 3}`} cx={x} cy={y} r="4" fill="#fff" />
      ))}
      <g transform="translate(290 170)"><g className="spin slow">
        <path d="M0 -58 L10 -10 L58 0 L10 10 L0 58 L-10 10 L-58 0 L-10 -10 Z" fill="#fff" opacity="0.28" />
      </g></g>
      {[[170, 230], [340, 40], [220, 30]].map(([x, y], i) => <circle key={i} className={`twinkle t${i}`} cx={x} cy={y} r="2.5" fill="#fff" />)}
    </svg>
  ),
  supercell: () => (
    <svg {...box}>
      <Bg id="sc" stops={["#0f2a6b", "#1d4ed8", "#f59e0b"]} />
      <path className="bob" d="M226 130 L244 84 L270 116 L290 72 L310 116 L336 84 L354 130 Z" fill="#fde68a" opacity="0.9" />
      <rect className="bob" x="226" y="130" width="128" height="16" rx="4" fill="#f59e0b" />
      {[[200, 210, 0], [300, 220, 1], [250, 190, 2]].map(([x, y, i]) => (
        <ellipse key={i} className={`coin c${i}`} cx={x} cy={y} rx="16" ry="16" fill="#fbbf24" stroke="#fde68a" strokeWidth="3" />
      ))}
      <path className="bob b2" d="M180 90 l14 -14 h16 l14 14 -22 26z" fill="#a5f3fc" opacity="0.85" />
    </svg>
  ),
};

function Generic({ slug, mark }: { slug: string; mark: string }) {
  return (
    <div className="hs-generic" style={{ background: gradientOf(slug, mark) }}>
      <span className="hit-art">{mark}</span>
      <svg {...box}>
        {[[220, 60, 0], [300, 200, 1], [180, 220, 2], [330, 100, 0]].map(([x, y, i], k) => (
          <circle key={k} className={`bob b${i}`} cx={x} cy={y} r={10 + k * 4} fill="#fff" opacity="0.14" />
        ))}
      </svg>
    </div>
  );
}
