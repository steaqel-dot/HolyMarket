// Holi 2D — the SVG rig, drawn from the approved "Bell" reference (r1): a soft velvet violet
// bell-ghost in three-quarter view, light face patch, cream almond eyes under heavy lids,
// asymmetric brows, a small smirk, one arm raised, one soft asymmetric wave along the hem.
// No outlines: volume comes from soft gradients, like the reference render.
// Coordinates: origin at the hem centre; body spans about x -69…75, y -145…3.
import type { Pose } from "./types";

const NS = "http://www.w3.org/2000/svg";
let uid = 0;

export const COLORS = {
  bodyHi: "#B696E8",
  body: "#9A6DD3",
  bodyLo: "#8658C6",
  rim: "#6A42AB",
  patchHi: "#D8BBF7",
  patch: "#C7A5EE",
  patchEdge: "#AF8BE2",
  lid: "#B088E3",
  ink: "#4A2C70",
  sclera: "#F7E5D3",
  pupil: "#3D2463",
  iris: "#5A3D88",
  mouthIn: "#4A2C70",
  tongue: "#E98AB0",
  blush: "#F39AC8",
  sweat: "#C9ECFF",
};

/** Body outline control points, clockwise from the top (a smooth closed spline runs through them).
 *  Indices 7…11 are the hem, which sways. */
const OUTLINE: [number, number][] = [
  [-54.9, -120.3], [-42.1, -135.7], [-23.6, -145.4], [-2.2, -147.9], [18.5, -142.8], [35.4, -130.9], [47, -104], [55, -70], [64, -35], [75, -14], [64, -3], [39, -1], [15, -6], [-10, -1], [-36, 5], [-59, 2], [-67, -6], [-65, -27], [-62, -58], [-60, -84],
];
const HEM = [10, 11, 12, 13, 14, 15];

const PATCH: [number, number][] = [
  [-38.1, -118], [-19.1, -129], [-3.9, -131], [14.1, -129], [31.2, -122], [40.8, -106], [43.6, -90], [39.8, -73], [28.4, -64], [7.5, -58], [-14.3, -57], [-33.3, -60], [-42.9, -70], [-45.7, -88], [-43.8, -105],
];

interface EyeCfg { x: number; y: number; rx: number; ry: number; rot: number }
const EYES: [EyeCfg, EyeCfg] = [
  { x: -22, y: -85, rx: 16.2, ry: 14, rot: -9 }, // viewer's left: nearer, larger, lower
  { x: 22, y: -100, rx: 14.4, ry: 13.2, rot: -12 },
];
const BROWS = [{ x: -28, y: -109, rot: -20 }, { x: 11, y: -125, rot: -6 }];
const MOUTH = { x: 8, y: -78 };
const SHOULDERS = [{ x: -58, y: -38 }, { x: 49, y: -66 }];
const ARM_LEN = 19;

type A = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: A = {}, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}
const f = (v: number) => (Math.round(v * 100) / 100).toString();
const sm = (v: number) => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };

/** Closed Catmull-Rom spline through points → cubic Bézier path. */
function spline(pts: [number, number][], closed = true, tension = 1): string {
  const n = pts.length;
  const P = (i: number) => pts[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const k = tension / 6;
    d += ` C${f(p1[0] + (p2[0] - p0[0]) * k)},${f(p1[1] + (p2[1] - p0[1]) * k)} ${f(p2[0] - (p3[0] - p1[0]) * k)},${f(p2[1] - (p3[1] - p1[1]) * k)} ${f(p2[0])},${f(p2[1])}`;
  }
  return closed ? d + "Z" : d;
}

interface EyeParts {
  cfg: EyeCfg; g: SVGGElement; content: SVGGElement; iris: SVGGElement;
  lid: SVGPathElement; lidLine: SVGPathElement; low: SVGPathElement; arc: SVGPathElement;
}

export class HoliRig {
  readonly svg: SVGSVGElement;
  private cache = new Map<Element, Record<string, string>>();
  private root: SVGGElement;
  private body: SVGPathElement;
  private bodyClip: SVGPathElement;
  private rim: SVGPathElement;
  private patchG: SVGGElement;
  private shadow: SVGEllipseElement;
  private face: SVGGElement;
  private eyes: [EyeParts, EyeParts];
  private brows: SVGPathElement[];
  private mouthG: SVGGElement;
  private mouth: SVGPathElement;
  private mouthClip: SVGPathElement;
  private tongue: SVGEllipseElement;
  private curl: SVGPathElement;
  private arms: SVGGElement[];
  private blush: SVGGElement;
  private sweat: SVGPathElement;
  private zzz: SVGTextElement[];
  private sparkles: { el: SVGPathElement; base: string }[];

  constructor(container: HTMLElement, label = "Холи") {
    const id = `holi${++uid}`;
    const svg = (this.svg = el("svg", { viewBox: "-100 -162 200 212", role: "img", "aria-label": label, overflow: "visible" }));
    svg.style.cssText = "display:block;width:100%;height:100%;overflow:visible;touch-action:manipulation;-webkit-tap-highlight-color:transparent";

    // ---------- defs
    const defs = el("defs", {}, svg);
    const grad = (tag: "radialGradient" | "linearGradient", gid: string, a: A, stops: [number, string, number?][]) => {
      const g = el(tag, { id: `${id}${gid}`, ...a }, defs);
      for (const [o, c, op] of stops) el("stop", { offset: o, "stop-color": c, "stop-opacity": op ?? 1 }, g);
      return `url(#${id}${gid})`;
    };
    const gBody = grad("radialGradient", "b", { cx: "34%", cy: "16%", r: "95%" }, [[0, COLORS.bodyHi], [0.45, COLORS.body], [1, COLORS.bodyLo]]);
    const gShade = grad("linearGradient", "s", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, COLORS.rim, 0], [0.7, COLORS.rim, 0.12], [1, COLORS.rim, 0.45]]);
    const gPatch = grad("radialGradient", "p", { cx: "40%", cy: "30%", r: "75%" }, [[0, COLORS.patchHi], [1, COLORS.patch]]);
    const gArm = grad("linearGradient", "a", { x1: 0, y1: 0, x2: 0, y2: 1 }, [[0, COLORS.bodyLo], [0.55, COLORS.body], [1, "#A27AD9"]]);
    const gHand = grad("radialGradient", "k", { cx: "38%", cy: "35%", r: "70%" }, [[0, "#AE84E6"], [1, "#8C61CC"]]);
    const gShadow = grad("radialGradient", "g", {}, [[0, "#3A2A4E", 0.3], [1, "#3A2A4E", 0]]);
    const gSheen = grad("radialGradient", "h", {}, [[0, "#fff", 0.38], [1, "#fff", 0]]);
    const cBody = el("clipPath", { id: `${id}cb` }, defs);
    this.bodyClip = el("path", {}, cBody);
    const cMouth = el("clipPath", { id: `${id}cm` }, defs);
    this.mouthClip = el("path", {}, cMouth);
    const eyeClip = EYES.map((e, i) => {
      const c = el("clipPath", { id: `${id}ce${i}` }, defs);
      el("ellipse", { rx: e.rx, ry: e.ry }, c);
      return `url(#${id}ce${i})`;
    });

    // ---------- layers (back → front)
    this.shadow = el("ellipse", { cx: 0, cy: 37, rx: 74, ry: 8, fill: gShadow }, svg);
    this.root = el("g", {}, svg);

    // arms sit behind the body; their roots disappear into it, like the reference
    this.arms = SHOULDERS.map(() => {
      const g = el("g", {}, this.root);
      // a soft mitten: tapered arm, round hand, a small thumb on the inner side
      el("path", { d: `M-9,-6 C-9.5,6 -10.5,${ARM_LEN - 6} -10,${ARM_LEN} L10,${ARM_LEN} C10.5,${ARM_LEN - 6} 9.5,6 9,-6Z`, fill: gArm }, g);
      el("circle", { cx: 0, cy: ARM_LEN, r: 11.5, fill: gHand }, g);
      el("circle", { cx: 9, cy: ARM_LEN - 6, r: 5, fill: "#9A6FD6" }, g);
      el("ellipse", { cx: -3.5, cy: ARM_LEN + 2, rx: 4, ry: 5, fill: "#fff", opacity: 0.14, class: "holi-detail" }, g);
      return g;
    });

    this.body = el("path", { fill: gBody, class: "holi-body" }, this.root);
    const inner = el("g", { "clip-path": `url(#${id}cb)` }, this.root);
    el("path", { d: "M-90,-70 H90 V20 H-90Z", fill: gShade }, inner);
    this.rim = el("path", { fill: "none", stroke: COLORS.rim, "stroke-width": 18, opacity: 0.05 }, inner);
    el("ellipse", { cx: -34, cy: -122, rx: 22, ry: 12, fill: gSheen, transform: "rotate(-32 -34 -122)", class: "holi-detail" }, inner);
    this.patchG = el("g", {}, inner);
    el("path", { d: spline(PATCH.map(([x, y]) => [x * 1.06 - 0.4, y * 1.04 + 3.6] as [number, number])), fill: COLORS.patchEdge, opacity: 0.55 }, this.patchG);
    el("path", { d: spline(PATCH), fill: gPatch }, this.patchG);

    // ---------- face
    this.face = el("g", {}, this.root);
    this.blush = el("g", { opacity: 0 }, this.face);
    el("ellipse", { cx: -33, cy: -68, rx: 8, ry: 4.2, fill: COLORS.blush, opacity: 0.7 }, this.blush);
    el("ellipse", { cx: 32, cy: -79, rx: 7, ry: 3.8, fill: COLORS.blush, opacity: 0.7 }, this.blush);

    this.eyes = EYES.map((cfg, i) => {
      const g = el("g", {}, this.face);
      const content = el("g", {}, g);
      el("ellipse", { rx: cfg.rx, ry: cfg.ry, fill: COLORS.sclera }, content);
      const clip = el("g", { "clip-path": eyeClip[i] }, content);
      const iris = el("g", {}, clip);
      el("ellipse", { rx: 10.6, ry: 11.6, fill: COLORS.iris }, iris);
      el("ellipse", { rx: 9.2, ry: 10.2, fill: COLORS.pupil }, iris);
      el("circle", { cx: -3, cy: -3.4, r: 1.9, fill: "#fff", opacity: 0.35, class: "holi-detail" }, iris);
      const low = el("path", { fill: COLORS.patch }, clip);
      const lid = el("path", { fill: COLORS.lid }, clip);
      const lidLine = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 1.9, "stroke-linecap": "round", class: "holi-line" }, clip);
      el("ellipse", { rx: cfg.rx, ry: cfg.ry, fill: "none", stroke: "#8E69C9", "stroke-width": 0.9, opacity: 0.6 }, content);
      const arc = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 3.2, "stroke-linecap": "round", class: "holi-line", opacity: 0 }, g);
      return { cfg, g, content, iris, lid, lidLine, low, arc };
    }) as [EyeParts, EyeParts];

    this.brows = BROWS.map(() =>
      el("path", { d: "M-8,2.2 Q0,-3 8,1.4", fill: "none", stroke: COLORS.ink, "stroke-width": 3.6, "stroke-linecap": "round", class: "holi-line holi-brow" }, this.face));

    this.mouthG = el("g", {}, this.face);
    this.mouth = el("path", { fill: COLORS.mouthIn, stroke: COLORS.ink, "stroke-width": 2.6, "stroke-linejoin": "round", "stroke-linecap": "round", class: "holi-line" }, this.mouthG);
    const tg = el("g", { "clip-path": `url(#${id}cm)` }, this.mouthG);
    this.tongue = el("ellipse", { rx: 4.2, ry: 3, fill: COLORS.tongue }, tg);
    this.curl = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 2.2, "stroke-linecap": "round", class: "holi-detail" }, this.mouthG);
    this.sweat = el("path", { d: "M0,-7 C3.5,-2 5.2,1.6 5.2,4.2 A5.2,5.2 0 0 1 -5.2,4.2 C-5.2,1.6 -3.5,-2 0,-7Z", fill: COLORS.sweat, stroke: "#7FB6DC", "stroke-width": 1, opacity: 0, class: "holi-detail" }, this.root);

    // ---------- effects
    const fx = el("g", { class: "holi-fx" }, svg);
    this.sparkles = ([[-82, -128, 1], [84, -118, 0.75], [62, -150, 0.55]] as const).map(([x, y, s]) => {
      const base = `translate(${x} ${y}) scale(${s})`;
      return { base, el: el("path", { d: "M0,-9 C1,-2 2,-1 9,0 C2,1 1,2 0,9 C-1,2 -2,1 -9,0 C-2,-1 -1,-2 0,-9Z", fill: "#FFD36E", transform: base, opacity: 0 }, fx) };
    });
    this.zzz = [0, 1, 2].map((i) => {
      const t = el("text", { "font-family": "Inter, system-ui, sans-serif", "font-weight": 800, "font-size": 13 + i * 4, fill: COLORS.body, stroke: "#fff", "stroke-width": 3, "paint-order": "stroke", opacity: 0 }, fx);
      t.textContent = "z";
      return t;
    });

    container.appendChild(svg);
  }

  private set(e: Element, k: string, v: string) {
    let c = this.cache.get(e);
    if (!c) this.cache.set(e, (c = {}));
    if (c[k] !== v) { c[k] = v; e.setAttribute(k, v); }
  }

  private outline(p: Pose, t: number): string {
    const a = p.hem, ph = t * 1.9 * p.hemSpeed, dr = p.drift;
    const pts = OUTLINE.map(([x, y]) => [x, y] as [number, number]);
    HEM.forEach((idx, i) => {
      pts[idx][1] += a * 2.2 * Math.sin(ph - i * 1.15);
      pts[idx][0] += dr * (0.6 + 0.4 * Math.sin(ph * 0.7 + i)) + a * 1.2 * Math.sin(ph * 0.8 + i * 0.9);
    });
    // corners and lower sides trail a little too
    for (const idx of [8, 9, 16, 17]) pts[idx][0] += dr * 0.5;
    return spline(pts);
  }

  private eye(e: EyeParts, side: number, p: Pose) {
    const { cfg } = e;
    const lid = side < 0 ? p.lidL : p.lidR;
    const low = side < 0 ? p.lowL : p.lowR;
    const turn = 1 + side * p.faceX * 0.012;
    const es = p.eyeScale;
    this.set(e.g, "transform", `translate(${f(cfg.x + p.faceX * 0.55)} ${cfg.y}) rotate(${cfg.rot}) scale(${f(es * turn)} ${f(es)})`);
    // pupils: the reference glances to the side; lookX/lookY move them inside the almond
    this.set(e.iris, "transform", `translate(${f(Math.max(-1.1, Math.min(1.1, p.lookX)) * (cfg.rx - 7))} ${f(1.5 + Math.max(-1, Math.min(1, p.lookY)) * (cfg.ry - 7.5))}) scale(${f(p.pupil)})`);
    const rx = cfg.rx + 2, ry = cfg.ry;
    // heavy upper lid; lidTilt > 0 droops the outer corner (sad)
    const edge = -ry - 1 + lid * (2 * ry + 2);
    const tl = p.lidTilt * 6 * (1 - lid * 0.6);
    const yo = edge + tl, yi = edge - tl;
    const yl = side < 0 ? yo : yi, yr = side < 0 ? yi : yo;
    const mid = (yl + yr) / 2 + 2.6 + lid * 2;
    this.set(e.lid, "d", `M${-rx},${-ry - 3} L${rx},${-ry - 3} L${rx},${f(yr)} Q0,${f(mid)} ${-rx},${f(yl)}Z`);
    this.set(e.lidLine, "d", `M${-rx},${f(yl)} Q0,${f(mid)} ${rx},${f(yr)}`);
    this.set(e.lidLine, "opacity", f(Math.min(1, lid / 0.08)));
    const le = ry + 1 - low * ry * 1.2;
    this.set(e.low, "d", `M${-rx},${ry + 3} L${rx},${ry + 3} L${rx},${f(le)} Q0,${f(le - 3 - low * 16)} ${-rx},${f(le)}Z`);
    // a shut eye becomes a soft "∪" line, a laughing eye a "∩" arch
    const closed = sm((lid - 0.76) / 0.18), laugh = sm((low - 0.4) / 0.2);
    const k = Math.max(closed, laugh);
    this.set(e.content, "opacity", f(1 - k));
    this.set(e.arc, "opacity", f(k));
    if (k > 0) {
      const up = laugh > closed;
      const yy = up ? 3 : 1;
      const bend = up ? -11 - laugh * 2 : 5;
      this.set(e.arc, "d", `M${f(-cfg.rx + 2)},${yy} Q0,${f(yy + bend * 2)} ${f(cfg.rx - 2)},${yy}`);
    }
  }

  apply(p: Pose, t: number) {
    this.set(this.root, "transform", `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot)} 0 -70) scale(${f(p.sx)} ${f(p.sy)})`);
    const lift = Math.min(1, Math.max(0, -p.y / 70));
    this.set(this.shadow, "transform", `translate(${f(p.x * 0.6)} 0) scale(${f(1 - lift * 0.4)} ${f(1 - lift * 0.3)})`);
    this.set(this.shadow, "opacity", f(1 - lift * 0.5));

    const d = this.outline(p, t);
    this.set(this.body, "d", d);
    this.set(this.bodyClip, "d", d);
    this.set(this.rim, "d", d);
    this.set(this.patchG, "transform", `translate(${f(p.faceX * 0.9)} ${f(p.faceY * 0.6)})`);

    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const deg = i === 0 ? p.armL : p.armR;
      const len = i === 0 ? p.armLs : p.armRs;
      const sh = SHOULDERS[i];
      this.set(this.arms[i], "transform", `translate(${f(sh.x + p.faceX * 0.15)} ${sh.y}) rotate(${f(-s * deg)}) scale(1 ${f(len)})`);
    }

    this.set(this.face, "transform", `translate(${f(p.faceX * 0.45)} ${f(p.faceY)}) rotate(${f(p.tilt)} 0 -85)`);
    this.eye(this.eyes[0], -1, p);
    this.eye(this.eyes[1], 1, p);

    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const b = BROWS[i];
      const y = b.y + Math.max(-10, (i === 0 ? p.browLY : p.browRY) - (p.eyeScale - 1) * 14);
      this.set(this.brows[i], "transform", `translate(${f(b.x + p.faceX * 0.55)} ${f(y)}) rotate(${f(b.rot + s * p.browTilt * 22)})`);
    }

    // mouth: a small smirk; open → rounded
    const s = p.smile, o = Math.max(0, p.open), w = p.mouthW;
    const hw = 4.6 * w * (1 + 0.15 * Math.max(0, s));
    const yc = -s * 2;
    const yl = yc + p.skew * 2.2, yr = yc - p.skew * 2.2;
    const cu = s * 4.4 - o * 1.4;
    const cl = cu + 0.8 + o * 13 + Math.max(0, s) * o * 3;
    const sk = p.skew * 0.8, cx = hw * (0.5 + 0.5 * Math.min(1, o * 1.4));
    const md = `M${f(-hw)},${f(yl)} C${f(-hw * 0.5 + sk)},${f(cu)} ${f(hw * 0.5 + sk)},${f(cu)} ${f(hw)},${f(yr)} C${f(cx + sk)},${f(cl)} ${f(-cx + sk)},${f(cl)} ${f(-hw)},${f(yl)}Z`;
    this.set(this.mouth, "d", md);
    this.set(this.mouthClip, "d", md);
    this.set(this.mouthG, "transform", `translate(${f(MOUTH.x + p.faceX * 0.65)} ${MOUTH.y})`);
    this.set(this.tongue, "opacity", f(Math.min(1, o * 3) * p.tongue));
    this.set(this.tongue, "transform", `translate(${f(sk)} ${f((cu + cl) * 0.38 + 3)}) scale(${f(Math.max(0.5, hw / 5.6))} 1)`);
    // the little curl at the corner that makes the reference's smirk
    const curlK = Math.max(0, Math.min(1, p.skew * 2.5)) * Math.max(0, 1 - o * 3) * Math.max(0, Math.min(1, s * 2));
    this.set(this.curl, "opacity", f(curlK));
    this.set(this.curl, "d", `M${f(hw - 0.3)},${f(yr + 0.2)} q1.9,-0.4 2.4,-2.6`);

    // effects
    this.set(this.blush, "opacity", f(p.blush));
    this.set(this.sweat, "opacity", f(p.sweat));
    this.set(this.sweat, "transform", `translate(${f(42 + p.faceX * 0.3)} ${f(-121 + ((t * 5) % 5) * p.sweat)}) rotate(14)`);
    for (let i = 0; i < 3; i++) {
      const ph = (t * 0.35 + i / 3) % 1;
      this.set(this.zzz[i], "opacity", f(p.zzz * Math.sin(Math.PI * ph)));
      this.set(this.zzz[i], "transform", `translate(${f(40 + ph * 26 + Math.sin(ph * 6) * 4)} ${f(-128 - ph * 38)})`);
    }
    this.sparkles.forEach((sp, i) => {
      const k = p.sparkle * (0.5 + 0.5 * Math.sin(t * 5 + i * 2.1));
      this.set(sp.el, "opacity", f(k));
      this.set(sp.el, "transform", `${sp.base} scale(${f(0.6 + 0.5 * k)}) rotate(${f(t * 40 + i * 30)})`);
    });
  }

  dispose() { this.svg.remove(); this.cache.clear(); }
}
