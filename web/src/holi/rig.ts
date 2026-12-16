// Holi 2D — the SVG rig: builds the layered character once and redraws it from a Pose.
// Coordinates: origin at the centre of the hem line; the body spans x -62…62, y -150…0.
import type { Pose } from "./types";

const NS = "http://www.w3.org/2000/svg";
let uid = 0;

export const COLORS = {
  light: "#C7A8FF",
  mid: "#9A6CF2",
  deep: "#6B3FD0",
  line: "#3A1F73",
  sclera: "#FFFDFC",
  iris: "#2B1656",
  irisRing: "#5A35A8",
  mouth: "#3A1A5E",
  tongue: "#FF8FB8",
  blush: "#FF9AD5",
  sweat: "#BFE6FF",
};

const W = 64; // half body width
const HEM = -13; // hem baseline
const EYE = { x: 26.5, y: -93, rx: 18, ry: 21.5 };
const BROW = { x: 27, y: -126 };
const MOUTH_Y = -60;
const SHOULDER = { x: 62, y: -60 };
const ARM_LEN = 22;

type A = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: A = {}, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}
const f = (v: number) => (Math.round(v * 100) / 100).toString();

interface EyeParts { g: SVGGElement; iris: SVGGElement; lid: SVGPathElement; lidLine: SVGPathElement; low: SVGPathElement; lowLine: SVGPathElement; ring: SVGEllipseElement; content: SVGGElement; arc: SVGPathElement }

export class HoliRig {
  readonly svg: SVGSVGElement;
  private cache = new Map<Element, Record<string, string>>();
  private root: SVGGElement;
  private body: SVGPathElement;
  private bodyShade: SVGPathElement;
  private sheen: SVGEllipseElement;
  private shadow: SVGEllipseElement;
  private face: SVGGElement;
  private eyes: [EyeParts, EyeParts];
  private brows: [SVGPathElement, SVGPathElement];
  private mouth: SVGPathElement;
  private mouthClip: SVGPathElement;
  private tongue: SVGEllipseElement;
  private arms: [SVGGElement, SVGGElement];
  private blush: SVGGElement;
  private sweat: SVGPathElement;
  private zzz: SVGTextElement[];
  private sparkles: SVGPathElement[];

  constructor(container: HTMLElement, label = "Холи") {
    const id = `holi${++uid}`;
    const svg = (this.svg = el("svg", {
      viewBox: "-100 -178 200 206", class: "holi-svg", role: "img", "aria-label": label,
      overflow: "visible",
    }));
    svg.style.cssText = "display:block;width:100%;height:100%;overflow:visible;touch-action:manipulation;-webkit-tap-highlight-color:transparent";

    // ---- defs
    const defs = el("defs", {}, svg);
    const g1 = el("radialGradient", { id: `${id}b`, cx: "36%", cy: "22%", r: "88%" }, defs);
    el("stop", { offset: "0", "stop-color": COLORS.light }, g1);
    el("stop", { offset: ".42", "stop-color": COLORS.mid }, g1);
    el("stop", { offset: "1", "stop-color": COLORS.deep }, g1);
    const g2 = el("linearGradient", { id: `${id}s`, x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
    el("stop", { offset: "0", "stop-color": COLORS.deep, "stop-opacity": "0" }, g2);
    el("stop", { offset: "1", "stop-color": "#4A2399", "stop-opacity": ".55" }, g2);
    const g3 = el("radialGradient", { id: `${id}h` }, defs);
    el("stop", { offset: "0", "stop-color": "#fff", "stop-opacity": ".55" }, g3);
    el("stop", { offset: "1", "stop-color": "#fff", "stop-opacity": "0" }, g3);
    const g4 = el("radialGradient", { id: `${id}g` }, defs);
    el("stop", { offset: "0", "stop-color": "#2A1458", "stop-opacity": ".32" }, g4);
    el("stop", { offset: "1", "stop-color": "#2A1458", "stop-opacity": "0" }, g4);
    const g5 = el("linearGradient", { id: `${id}a`, x1: "0", y1: "0", x2: "0", y2: "1" }, defs);
    el("stop", { offset: "0", "stop-color": COLORS.mid }, g5);
    el("stop", { offset: "1", "stop-color": "#7E52DE" }, g5);
    const clipBody = el("clipPath", { id: `${id}cb` }, defs);
    const clipBodyPath = el("path", {}, clipBody);
    const mClip = el("clipPath", { id: `${id}cm` }, defs);
    this.mouthClip = el("path", {}, mClip);
    const eyeClips = [-1, 1].map((s) => {
      const c = el("clipPath", { id: `${id}ce${s > 0 ? "r" : "l"}` }, defs);
      el("ellipse", { cx: 0, cy: 0, rx: EYE.rx, ry: EYE.ry }, c);
      return c.id;
    });

    // ---- layers
    this.shadow = el("ellipse", { cx: 0, cy: 16, rx: 48, ry: 7, fill: `url(#${id}g)` }, svg);
    this.root = el("g", {}, svg);

    const fx = el("g", { class: "holi-fx" }, svg);
    this.sparkles = [[-78, -138, 1], [76, -112, 0.7], [64, -160, 0.5]].map(([x, y, s]) =>
      el("path", { d: "M0,-9 C1,-2 2,-1 9,0 C2,1 1,2 0,9 C-1,2 -2,1 -9,0 C-2,-1 -1,-2 0,-9Z", fill: "#FFD36E", transform: `translate(${x} ${y}) scale(${s})`, opacity: 0 }, fx));
    this.zzz = [0, 1, 2].map((i) =>
      el("text", { x: 0, y: 0, "font-family": "Inter, system-ui, sans-serif", "font-weight": 800, "font-size": 14 + i * 4, fill: COLORS.mid, stroke: "#fff", "stroke-width": 3, "paint-order": "stroke", opacity: 0 }, fx));
    this.zzz.forEach((z) => (z.textContent = "z"));

    this.armsBack = el("g", {}, this.root);
    this.arms = [0, 1].map(() => {
      const g = el("g", {}, this.armsBack);
      el("rect", { x: -8.2, y: -6, width: 16.4, height: ARM_LEN + 10, rx: 8.2, fill: `url(#${id}a)`, stroke: COLORS.line, "stroke-width": 3.2, class: "holi-line" }, g);
      el("ellipse", { cx: -2.5, cy: ARM_LEN - 3, rx: 3, ry: 4.5, fill: "#fff", opacity: 0.22, class: "holi-detail" }, g);
      return g;
    }) as [SVGGElement, SVGGElement];
    this.body = el("path", { fill: `url(#${id}b)`, stroke: COLORS.line, "stroke-width": 3.4, "stroke-linejoin": "round", class: "holi-line" }, this.root);
    const inner = el("g", { "clip-path": `url(#${id}cb)` }, this.root);
    this.bodyShade = el("path", { fill: `url(#${id}s)` }, inner);
    this.sheen = el("ellipse", { cx: -28, cy: -126, rx: 20, ry: 11, fill: `url(#${id}h)`, transform: "rotate(-28 -28 -126)", class: "holi-detail" }, inner);
    this.bodyClipPath = clipBodyPath;
    // raised arms come in front of the body so a wave or a stretch is clearly visible
    this.armsFront = el("g", {}, this.root);


    // ---- face
    this.face = el("g", {}, this.root);
    this.blush = el("g", { opacity: 0 }, this.face);
    for (const s of [-1, 1]) el("ellipse", { cx: s * 44, cy: -66, rx: 9, ry: 5, fill: COLORS.blush, opacity: 0.75 }, this.blush);

    this.eyes = [-1, 1].map((_s, i) => {
      const g = el("g", {}, this.face);
      const content = el("g", {}, g);
      el("ellipse", { cx: 0, cy: 0, rx: EYE.rx, ry: EYE.ry, fill: COLORS.sclera }, content);
      const clip = el("g", { "clip-path": `url(#${eyeClips[i]})` }, content);
      const iris = el("g", {}, clip);
      el("circle", { r: 13, fill: COLORS.irisRing }, iris);
      el("circle", { r: 11, fill: COLORS.iris }, iris);
      el("circle", { cx: -4.4, cy: -5.2, r: 4.2, fill: "#fff" }, iris);
      el("circle", { cx: 4.2, cy: 4.4, r: 2, fill: "#fff", opacity: 0.85 }, iris);
      const lid = el("path", { fill: "#9266EE" }, clip);
      const lidLine = el("path", { fill: "none", stroke: COLORS.line, "stroke-width": 2.6, "stroke-linecap": "round", class: "holi-line" }, clip);
      const low = el("path", { fill: "#9A6FF0" }, clip);
      const lowLine = el("path", { fill: "none", stroke: COLORS.line, "stroke-width": 2.2, "stroke-linecap": "round", class: "holi-line" }, clip);
      const ring = el("ellipse", { cx: 0, cy: 0, rx: EYE.rx, ry: EYE.ry, fill: "none", stroke: COLORS.line, "stroke-width": 3, class: "holi-line" }, content);
      const arc = el("path", { fill: "none", stroke: COLORS.line, "stroke-width": 4.6, "stroke-linecap": "round", class: "holi-line", opacity: 0 }, g);
      return { g, content, iris, lid, lidLine, low, lowLine, ring, arc };
    }) as [EyeParts, EyeParts];

    this.brows = [-1, 1].map(() =>
      el("path", { d: "M-9,2.5 Q0,-3.5 9,2.5", fill: "none", stroke: COLORS.line, "stroke-width": 4.4, "stroke-linecap": "round", class: "holi-line holi-detail" }, this.face)) as [SVGPathElement, SVGPathElement];

    const mg = el("g", {}, this.face);
    this.mouth = el("path", { fill: COLORS.mouth, stroke: COLORS.mouth, "stroke-width": 3.2, "stroke-linejoin": "round", "stroke-linecap": "round", class: "holi-line" }, mg);
    const tg = el("g", { "clip-path": `url(#${id}cm)` }, mg);
    this.tongue = el("ellipse", { rx: 7, ry: 5, fill: COLORS.tongue }, tg);
    this.sweat = el("path", { d: "M0,-8 C4,-2 6,2 6,5 A6,6 0 0 1 -6,5 C-6,2 -4,-2 0,-8Z", fill: COLORS.sweat, stroke: COLORS.line, "stroke-width": 2, opacity: 0, class: "holi-detail" }, this.root);

    container.appendChild(svg);
  }
  private bodyClipPath: SVGPathElement;
  private armsBack!: SVGGElement;
  private armsFront!: SVGGElement;

  private set(e: Element, k: string, v: string) {
    let c = this.cache.get(e);
    if (!c) this.cache.set(e, (c = {}));
    if (c[k] !== v) { c[k] = v; e.setAttribute(k, v); }
  }

  /** Body outline: dome, slightly flared sides, a short soft three-scallop hem that sways. */
  private bodyPath(p: Pose, t: number): string {
    const a = p.hem, ph = t * 2.1 * p.hemSpeed, dr = p.drift;
    const L = -W, R = W;
    let d = `M${f(L + dr * 0.7)},${f(HEM - 1.5)}`;
    d += ` C${f(L - 5 + dr * 0.4)},-40 ${L - 2},-70 ${L},-92`;
    d += ` C${L + 1},-128 ${f(L * 0.58)},-148 0,-148 C${f(R * 0.58)},-148 ${R - 1},-128 ${R},-92`;
    d += ` C${R + 2},-70 ${f(R + 5 + dr * 0.4)},-40 ${f(R + dr * 0.7)},${HEM}`;
    // hem: right → left, three rounded scallops, asymmetric ("edge in the wind")
    const xs = [R, R / 3 + 2 * a * Math.sin(ph * 0.8), L / 3 + 2 * a * Math.sin(ph * 0.8 + 2), L];
    const ys = [HEM, HEM - 6.5 + a * 1.6 * Math.sin(ph + 1), HEM - 6 + a * 1.6 * Math.sin(ph + 2.6), HEM - 1.5];
    const depth = [15.5, 14, 12.5];
    for (let i = 0; i < 3; i++) {
      const k = depth[i] * (1 + 0.18 * a * Math.sin(ph + i * 2.1));
      const x0 = xs[i] + dr, x1 = xs[i + 1] + dr;
      d += ` C${f(x0 - 2)},${f(ys[i] + k)} ${f(x1 + 2)},${f(ys[i + 1] + k)} ${f(x1)},${f(ys[i + 1])}`;
    }
    return d + "Z";
  }

  private eye(e: EyeParts, s: number, p: Pose) {
    const lid = s < 0 ? p.lidL : p.lidR;
    const low = s < 0 ? p.lowL : p.lowR;
    const turn = 1 + s * p.faceX * 0.014; // near eye slightly bigger on a head turn
    const es = p.eyeScale;
    this.set(e.g, "transform", `translate(${f(s * EYE.x + p.faceX * 0.5)} ${EYE.y}) scale(${f(es * turn)} ${f(es)})`);
    this.set(e.iris, "transform", `translate(${f(p.lookX * 6.5 + p.faceX * 0.25)} ${f(p.lookY * 7)}) scale(${f(p.pupil)})`);
    const rx = EYE.rx + 3, ry = EYE.ry;
    // upper lid edge: from top (0 = open) to bottom (1 = closed); tilt > 0 droops the outer corner (sad)
    const edge = -ry - 1 + lid * (2 * ry + 3);
    const tl = p.lidTilt * 7 * (1 - lid * 0.6);
    const yo = edge + tl, yi = edge - tl; // outer / inner corner
    const yl = s < 0 ? yo : yi, yr = s < 0 ? yi : yo;
    const bulge = 4 + lid * 3;
    const mid = (yl + yr) / 2 + bulge;
    this.set(e.lid, "d", `M${-rx},${-ry - 4} L${rx},${-ry - 4} L${rx},${f(yr)} Q0,${f(mid)} ${-rx},${f(yl)}Z`);
    this.set(e.lidLine, "d", `M${-rx},${f(yl)} Q0,${f(mid)} ${rx},${f(yr)}`);
    this.set(e.lidLine, "opacity", lid > 0.06 ? "1" : f(lid / 0.06));
    // lower lid: rises with an upward arch (smiling eyes)
    const le = ry + 1 - low * (ry * 1.25);
    const arch = le - 5 - low * 30;
    this.set(e.low, "d", `M${-rx},${ry + 4} L${rx},${ry + 4} L${rx},${f(le)} Q0,${f(arch)} ${-rx},${f(le)}Z`);
    this.set(e.lowLine, "d", `M${-rx},${f(le)} Q0,${f(arch)} ${rx},${f(le)}`);
    this.set(e.lowLine, "opacity", f(Math.min(1, Math.max(0, (low - 0.15) * 4))));
    // closed eye → a soft "∪" line; laughing eye → a "∩" arch. Cross-fade from the open eye.
    const sm = (v: number) => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };
    const closed = sm((lid - 0.74) / 0.2), laugh = sm((low - 0.4) / 0.2);
    const k = Math.max(closed, laugh);
    this.set(e.content, "opacity", f(1 - k));
    this.set(e.arc, "opacity", f(k));
    if (k > 0) {
      const bend = laugh > closed ? -15 - laugh * 3 : 7;
      const yy = laugh > closed ? 5 : 2;
      this.set(e.arc, "d", `M${-EYE.rx + 2},${yy} Q0,${f(yy + bend * 2)} ${EYE.rx - 2},${yy}`);
    }
  }

  private mouthPath(p: Pose) {
    const s = p.smile, o = Math.max(0, p.open), w = p.mouthW;
    const hw = 12 * w * (1 + 0.12 * Math.max(0, s));
    const yc = -s * 3.6;
    const yl = yc + p.skew * 3.2, yr = yc - p.skew * 3.2;
    const cu = s * 7.5 - o * 2.5;
    const cl = cu + 1.2 + o * 24 + Math.max(0, s) * o * 6;
    const sk = p.skew * 1.5, cx = hw * (0.5 + 0.5 * Math.min(1, o * 1.4));
    // cubic curves: closed = a soft smile line, open = a rounded "O"
    return {
      d: `M${f(-hw)},${f(yl)} C${f(-hw * 0.5 + sk)},${f(cu)} ${f(hw * 0.5 + sk)},${f(cu)} ${f(hw)},${f(yr)} C${f(cx + sk)},${f(cl)} ${f(-cx + sk)},${f(cl)} ${f(-hw)},${f(yl)}Z`,
      cu: cu * 0.75, cl: cl * 0.75, hw,
    };
  }

  apply(p: Pose, t: number) {
    // body: float/lean/squash; squash pivots on the hem line
    this.set(this.root, "transform", `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot)} 0 -75) scale(${f(p.sx)} ${f(p.sy)})`);
    const lift = Math.min(1, Math.max(0, -p.y / 70));
    this.set(this.shadow, "transform", `translate(${f(p.x * 0.6)} 0) scale(${f(1 - lift * 0.45)} ${f(1 - lift * 0.3)})`);
    this.set(this.shadow, "opacity", f(1 - lift * 0.55));

    const bd = this.bodyPath(p, t);
    this.set(this.body, "d", bd);
    this.set(this.bodyClipPath, "d", bd);
    this.set(this.bodyShade, "d", `M-80,-60 L80,-60 L80,20 L-80,20Z`);
    this.set(this.sheen, "transform", `translate(${f(-p.faceX * 0.35)} 0) rotate(-28 -28 -126)`);

    // arms (left is s = -1); rotation positive = outward
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const deg = i === 0 ? p.armL : p.armR;
      const len = i === 0 ? p.armLs : p.armRs;
      const arm = this.arms[i];
      if (deg > 92 && arm.parentNode !== this.armsFront) this.armsFront.appendChild(arm);
      else if (deg < 84 && arm.parentNode !== this.armsBack) this.armsBack.appendChild(arm);
      this.set(this.arms[i], "transform",
        `translate(${f(s * SHOULDER.x + p.faceX * 0.2)} ${SHOULDER.y}) rotate(${f(-s * deg)}) scale(1 ${f(len)})`);
    }

    // face group: head turn + tilt
    this.set(this.face, "transform", `translate(${f(p.faceX)} ${f(p.faceY)}) rotate(${f(p.tilt)} 0 -90)`);
    this.eye(this.eyes[0], -1, p);
    this.eye(this.eyes[1], 1, p);

    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const y = BROW.y + Math.max(-11, (i === 0 ? p.browLY : p.browRY) - (p.eyeScale - 1) * 16);
      this.set(this.brows[i], "transform", `translate(${f(s * BROW.x + p.faceX * 0.5)} ${f(y)}) rotate(${f(s * p.browTilt * 22)})`);
    }

    const m = this.mouthPath(p);
    this.set(this.mouth, "d", m.d);
    this.set(this.mouthClip, "d", m.d);
    const mg = this.mouth.parentNode as SVGGElement;
    this.set(mg, "transform", `translate(${f(p.faceX * 0.6)} ${MOUTH_Y})`);
    const tongueOn = Math.min(1, p.open * 3) * p.tongue;
    this.set(this.tongue, "opacity", f(tongueOn));
    this.set(this.tongue, "transform", `translate(${f(p.skew * 1.5)} ${f((m.cu + m.cl) / 2 * 0.5 + 6)}) scale(${f(Math.max(0.4, m.hw / 12))} 1)`);

    // effects
    this.set(this.blush, "opacity", f(p.blush));
    this.set(this.sweat, "opacity", f(p.sweat));
    this.set(this.sweat, "transform", `translate(${f(56 + p.faceX * 0.3)} ${f(-128 + (t * 6) % 6 * p.sweat)}) rotate(14)`);
    for (let i = 0; i < 3; i++) {
      const ph = (t * 0.35 + i / 3) % 1;
      const z = this.zzz[i];
      this.set(z, "opacity", f(p.zzz * Math.sin(Math.PI * ph)));
      this.set(z, "transform", `translate(${f(52 + ph * 26 + Math.sin(ph * 6) * 4)} ${f(-130 - ph * 40)})`);
    }
    this.sparkles.forEach((sp, i) => {
      const k = p.sparkle * (0.5 + 0.5 * Math.sin(t * 5 + i * 2.1));
      const base = sp.getAttribute("data-b") ?? sp.getAttribute("transform")!;
      if (!sp.hasAttribute("data-b")) sp.setAttribute("data-b", base);
      this.set(sp, "opacity", f(k));
      this.set(sp, "transform", `${base} scale(${f(0.6 + 0.5 * k)}) rotate(${f(t * 40 + i * 30)})`);
    });
  }

  dispose() { this.svg.remove(); this.cache.clear(); }
}
