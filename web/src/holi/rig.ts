// Holi 2D — cut-out rig built from the approved render (the "Bell", r1).
// The body and both arms are layers cut from the render itself (velvet texture, light, shape
// exactly as approved); the face was cleaned off the body layer and is redrawn as vector parts
// (eyes, lids, pupils, brows, mouth) at the render's exact positions so it can animate.
// Units: 1 unit = 4 px of the 1024 px render; origin at the hem centre (render px 529, 740).
import armLUrl from "./assets/armL.webp";
import armRUrl from "./assets/armR.webp";
import bodyUrl from "./assets/body.webp";
import type { Pose } from "./types";

const NS = "http://www.w3.org/2000/svg";
let uid = 0;

export const COLORS = {
  ink: "#3B2360",
  lid: "#A07CDB",
  lidShade: "#9370D2",
  sclera: "#F7E8D7",
  pupil: "#382158",
  pupilHi: "#5A3E86",
  mouthIn: "#3B2360",
  tongue: "#E98AB0",
  blush: "#F39AC8",
  sweat: "#C9ECFF",
  body: "#9468D2",
};

// layer placement (units), measured on the render
const BODY = { x: -62.5, y: -131.75, w: 125.5, h: 132.75 };
const ARMS = [
  { url: armLUrl, x: -71, y: -59.25, w: 15.75, h: 48.75, px: -59.25, py: -35, rest: 36 },
  { url: armRUrl, x: 41.25, y: -84.5, w: 24.5, h: 33.75, px: 45.75, py: -61.25, rest: 152 },
];
interface EyeCfg { x: number; y: number; rx: number; ry: number; rot: number; prx: number; pry: number }
const EYES: [EyeCfg, EyeCfg] = [
  { x: -22.75, y: -77.5, rx: 14.3, ry: 13.3, rot: -20, prx: 7, pry: 9.4 }, // viewer's left: nearer, larger
  { x: 15.25, y: -91.25, rx: 12.1, ry: 13.1, rot: -22, prx: 6.2, pry: 9 },
];
const BROWS = [
  { x: -28.75, y: -97.5, len: 13.5, arch: 1.6, rot: -25 },
  { x: 4, y: -113, len: 13.6, arch: 3.4, rot: -8 },
];
const MOUTH = { x: 2.5, y: -71.5 };
const PATCH_CENTER = { x: -3, y: -85 };

type A = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: A = {}, parent?: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}
const f = (v: number) => (Math.round(v * 100) / 100).toString();
const sm = (v: number) => { v = Math.min(1, Math.max(0, v)); return v * v * (3 - 2 * v); };
const cl = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface EyeParts {
  cfg: EyeCfg; g: SVGGElement; content: SVGGElement; iris: SVGGElement;
  lid: SVGPathElement; lidLine: SVGPathElement; low: SVGPathElement; arc: SVGPathElement; cover: SVGEllipseElement;
}

export class HoliRig {
  readonly svg: SVGSVGElement;
  private cache = new Map<Element, Record<string, string>>();
  private root: SVGGElement;
  private bodyG: SVGGElement;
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
    const svg = (this.svg = el("svg", { viewBox: "-100 -158 200 212", role: "img", "aria-label": label, overflow: "visible" }));
    svg.style.cssText = "display:block;width:100%;height:100%;overflow:visible;touch-action:manipulation;-webkit-tap-highlight-color:transparent";

    const defs = el("defs", {}, svg);
    const sh = el("radialGradient", { id: `${id}g` }, defs);
    el("stop", { offset: 0, "stop-color": "#3A2A4E", "stop-opacity": 0.3 }, sh);
    el("stop", { offset: 1, "stop-color": "#3A2A4E", "stop-opacity": 0 }, sh);
    const ir = el("radialGradient", { id: `${id}i`, cx: "40%", cy: "35%", r: "70%" }, defs);
    el("stop", { offset: 0, "stop-color": COLORS.pupilHi }, ir);
    el("stop", { offset: 1, "stop-color": COLORS.pupil }, ir);
    const lg = el("linearGradient", { id: `${id}l`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el("stop", { offset: 0, "stop-color": COLORS.lidShade }, lg);
    el("stop", { offset: 1, "stop-color": COLORS.lid }, lg);
    const cMouth = el("clipPath", { id: `${id}cm` }, defs);
    this.mouthClip = el("path", {}, cMouth);
    const eyeClip = EYES.map((e, i) => {
      const c = el("clipPath", { id: `${id}ce${i}` }, defs);
      el("ellipse", { rx: e.rx, ry: e.ry }, c);
      return `url(#${id}ce${i})`;
    });

    this.shadow = el("ellipse", { cx: 0, cy: 22, rx: 66, ry: 7, fill: `url(#${id}g)` }, svg);
    this.root = el("g", {}, svg);
    // arms behind the body (as in the render, their roots disappear into it)
    this.arms = ARMS.map((a) => {
      const g = el("g", {}, this.root);
      el("image", { href: a.url, x: a.x, y: a.y, width: a.w, height: a.h, preserveAspectRatio: "none" }, g);
      return g;
    });
    this.bodyG = el("g", {}, this.root);
    el("image", { href: bodyUrl, x: BODY.x, y: BODY.y, width: BODY.w, height: BODY.h, preserveAspectRatio: "none" }, this.bodyG);

    // ---------- face (vector, drawn in the render's style)
    this.face = el("g", {}, this.bodyG);
    this.blush = el("g", { opacity: 0 }, this.face);
    el("ellipse", { cx: -31, cy: -61, rx: 7.5, ry: 3.8, fill: COLORS.blush, opacity: 0.65 }, this.blush);
    el("ellipse", { cx: 24, cy: -76, rx: 6.5, ry: 3.4, fill: COLORS.blush, opacity: 0.65 }, this.blush);

    this.eyes = EYES.map((cfg, i) => {
      const g = el("g", {}, this.face);
      // a lid-coloured socket under everything: a shut eye is the lid, never the bare face
      const cover = el("ellipse", { rx: cfg.rx, ry: cfg.ry, fill: `url(#${id}l)`, opacity: 0 }, g);
      const content = el("g", {}, g);
      el("ellipse", { rx: cfg.rx, ry: cfg.ry, fill: COLORS.sclera }, content);
      const clip = el("g", { "clip-path": eyeClip[i] }, content);
      const iris = el("g", {}, clip);
      el("ellipse", { rx: cfg.prx, ry: cfg.pry, fill: `url(#${id}i)` }, iris);
      el("ellipse", { cx: -cfg.prx * 0.35, cy: -cfg.pry * 0.45, rx: 1.3, ry: 1.1, fill: "#fff", opacity: 0.3, class: "holi-detail" }, iris);
      const low = el("path", { fill: COLORS.lid }, clip);
      const lid = el("path", { fill: `url(#${id}l)` }, clip);
      const lidLine = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 1.5, "stroke-linecap": "round", class: "holi-line" }, clip);
      el("ellipse", { rx: cfg.rx, ry: cfg.ry, fill: "none", stroke: "#B89BE6", "stroke-width": 0.6, opacity: 0.8 }, content);
      const arc = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 2.4, "stroke-linecap": "round", class: "holi-line", opacity: 0 }, g);
      return { cfg, g, content, iris, lid, lidLine, low, arc, cover };
    }) as [EyeParts, EyeParts];

    this.brows = BROWS.map((b) =>
      el("path", { d: `M${-b.len / 2},${b.arch * 0.6} Q0,${-b.arch * 1.4} ${b.len / 2},${b.arch * 0.4}`, fill: "none", stroke: COLORS.ink, "stroke-width": 2.8, "stroke-linecap": "round", class: "holi-line holi-brow" }, this.face));

    this.mouthG = el("g", {}, this.face);
    this.mouth = el("path", { fill: COLORS.mouthIn, stroke: COLORS.ink, "stroke-width": 2.6, "stroke-linejoin": "round", "stroke-linecap": "round", class: "holi-line" }, this.mouthG);
    const tg = el("g", { "clip-path": `url(#${id}cm)` }, this.mouthG);
    this.tongue = el("ellipse", { rx: 3.6, ry: 2.6, fill: COLORS.tongue }, tg);
    this.curl = el("path", { fill: "none", stroke: COLORS.ink, "stroke-width": 1.8, "stroke-linecap": "round", class: "holi-detail" }, this.mouthG);
    this.sweat = el("path", { d: "M0,-6 C3,-1.7 4.4,1.4 4.4,3.6 A4.4,4.4 0 0 1 -4.4,3.6 C-4.4,1.4 -3,-1.7 0,-6Z", fill: COLORS.sweat, stroke: "#7FB6DC", "stroke-width": 0.8, opacity: 0, class: "holi-detail" }, this.bodyG);

    const fx = el("g", { class: "holi-fx" }, svg);
    this.sparkles = ([[-80, -118, 1], [80, -122, 0.75], [58, -148, 0.55]] as const).map(([x, y, s]) => {
      const base = `translate(${x} ${y}) scale(${s})`;
      return { base, el: el("path", { d: "M0,-9 C1,-2 2,-1 9,0 C2,1 1,2 0,9 C-1,2 -2,1 -9,0 C-2,-1 -1,-2 0,-9Z", fill: "#FFD36E", transform: base, opacity: 0 }, fx) };
    });
    this.zzz = [0, 1, 2].map((i) => {
      const t = el("text", { "font-family": "Inter, system-ui, sans-serif", "font-weight": 800, "font-size": 12 + i * 4, fill: COLORS.body, stroke: "#fff", "stroke-width": 3, "paint-order": "stroke", opacity: 0 }, fx);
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

  private eye(e: EyeParts, side: number, p: Pose) {
    const { cfg } = e;
    const lid = side < 0 ? p.lidL : p.lidR;
    const low = side < 0 ? p.lowL : p.lowR;
    const turn = 1 + side * p.faceX * 0.01;
    const es = p.eyeScale;
    this.set(e.g, "transform", `translate(${f(cfg.x + p.faceX * 0.4)} ${cfg.y}) rotate(${cfg.rot}) scale(${f(es * turn)} ${f(es)})`);
    // pupils sit against the outer side of the almond in the render (lookX ≈ 0.6)
    const lx = cl(p.lookX, -1.1, 1.1), ly = cl(p.lookY, -1, 1);
    this.set(e.iris, "transform", `rotate(${-cfg.rot}) translate(${f(lx * (cfg.rx - cfg.prx + 0.6))} ${f(1 + ly * (cfg.ry - cfg.pry))}) scale(${f(p.pupil)})`);
    const rx = cfg.rx + 2, ry = cfg.ry;
    const edge = -ry - 1 + lid * (2 * ry + 2);
    const tl = p.lidTilt * 5 * (1 - lid * 0.6);
    const yo = edge + tl, yi = edge - tl;
    const yl = side < 0 ? yo : yi, yr = side < 0 ? yi : yo;
    const mid = (yl + yr) / 2 + 2 + lid * 1.5;
    this.set(e.lid, "d", `M${-rx},${-ry - 3} L${rx},${-ry - 3} L${rx},${f(yr)} Q0,${f(mid)} ${-rx},${f(yl)}Z`);
    this.set(e.lidLine, "d", `M${-rx},${f(yl)} Q0,${f(mid)} ${rx},${f(yr)}`);
    this.set(e.lidLine, "opacity", f(Math.min(1, lid / 0.08)));
    const le = ry + 1 - low * ry * 1.2;
    this.set(e.low, "d", `M${-rx},${ry + 3} L${rx},${ry + 3} L${rx},${f(le)} Q0,${f(le - 3 - low * 14)} ${-rx},${f(le)}Z`);
    // shut eye: the lid covers the socket with a soft "∪" lash line; laughing eye: a "∩" arch
    const closed = sm((lid - 0.76) / 0.18), laugh = sm((low - 0.4) / 0.2);
    const k = Math.max(closed, laugh);
    this.set(e.content, "opacity", f(1 - k));
    this.set(e.cover, "opacity", f(closed * (1 - laugh)));
    this.set(e.arc, "opacity", f(k));
    if (k > 0) {
      const up = laugh > closed;
      const yy = up ? 2.5 : 1;
      const bend = up ? -9 - laugh * 2 : 4;
      this.set(e.arc, "d", `M${f(-cfg.rx + 1.5)},${yy} Q0,${f(yy + bend * 2)} ${f(cfg.rx - 1.5)},${yy}`);
    }
  }

  apply(p: Pose, t: number) {
    this.set(this.root, "transform", `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot)} 0 -66) scale(${f(p.sx)} ${f(p.sy)})`);
    const lift = Math.min(1, Math.max(0, -p.y / 70));
    this.set(this.shadow, "transform", `translate(${f(p.x * 0.6)} 0) scale(${f(1 - lift * 0.4)} ${f(1 - lift * 0.3)})`);
    this.set(this.shadow, "opacity", f(1 - lift * 0.5));

    // the hem trails behind the sway: skew the body around its top
    const skew = p.drift * 0.5 + p.hem * 1.1 * Math.sin(t * 1.7 * p.hemSpeed);
    this.set(this.bodyG, "transform", `translate(0 ${BODY.y}) skewX(${f(-skew)}) translate(0 ${-BODY.y})`);

    for (let i = 0; i < 2; i++) {
      const a = ARMS[i];
      const s = i === 0 ? -1 : 1;
      const deg = i === 0 ? p.armL : p.armR;
      const len = i === 0 ? p.armLs : p.armRs;
      // the arms are cut from the render, so they swing in a narrower arc than the vector rig
      const r = cl(-s * (deg - a.rest) * 0.6, -80, 80);
      this.set(this.arms[i], "transform",
        `translate(${f(a.px + p.faceX * 0.12)} ${a.py}) rotate(${f(r)}) scale(${f(Math.sqrt(len))} ${f(len)}) translate(${-a.px} ${-a.py})`);
    }

    // face turns and tilts a little inside the light patch
    this.set(this.face, "transform", `translate(${f(p.faceX * 0.3)} ${f(p.faceY * 0.7)}) rotate(${f(p.tilt * 0.6)} ${PATCH_CENTER.x} ${PATCH_CENTER.y})`);
    this.eye(this.eyes[0], -1, p);
    this.eye(this.eyes[1], 1, p);

    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const b = BROWS[i];
      const y = b.y + Math.max(-8, ((i === 0 ? p.browLY : p.browRY) - (p.eyeScale - 1) * 12) * 0.8);
      this.set(this.brows[i], "transform", `translate(${f(b.x + p.faceX * 0.4)} ${f(y)}) rotate(${f(b.rot + s * p.browTilt * 22)})`);
    }

    const s = p.smile, o = Math.max(0, p.open), w = p.mouthW;
    const hw = 4.7 * w * (1 + 0.15 * Math.max(0, s));
    const yc = -s * 1.6;
    const yl = yc + p.skew * 1.8, yr = yc - p.skew * 1.8;
    const cu = s * 3.6 - o * 1.2;
    const clw = cu + 0.6 + o * 10 + Math.max(0, s) * o * 2.4;
    const sk = p.skew * 0.6, cx = hw * (0.5 + 0.5 * Math.min(1, o * 1.4));
    const md = `M${f(-hw)},${f(yl)} C${f(-hw * 0.5 + sk)},${f(cu)} ${f(hw * 0.5 + sk)},${f(cu)} ${f(hw)},${f(yr)} C${f(cx + sk)},${f(clw)} ${f(-cx + sk)},${f(clw)} ${f(-hw)},${f(yl)}Z`;
    this.set(this.mouth, "d", md);
    this.set(this.mouthClip, "d", md);
    this.set(this.mouthG, "transform", `translate(${f(MOUTH.x + p.faceX * 0.5)} ${MOUTH.y})`);
    this.set(this.tongue, "opacity", f(Math.min(1, o * 3) * p.tongue));
    this.set(this.tongue, "transform", `translate(${f(sk)} ${f((cu + clw) * 0.38 + 2.4)}) scale(${f(Math.max(0.5, hw / 4.7))} 1)`);
    const curlK = Math.max(0, Math.min(1, p.skew * 2.5)) * Math.max(0, 1 - o * 3) * Math.max(0, Math.min(1, s * 2));
    this.set(this.curl, "opacity", f(curlK));
    this.set(this.curl, "d", `M${f(hw - 0.3)},${f(yr + 0.2)} q1.5,-0.3 1.9,-2`);

    this.set(this.blush, "opacity", f(p.blush));
    this.set(this.sweat, "opacity", f(p.sweat));
    this.set(this.sweat, "transform", `translate(${f(36 + p.faceX * 0.3)} ${f(-110 + ((t * 5) % 5) * p.sweat)}) rotate(14)`);
    for (let i = 0; i < 3; i++) {
      const ph = (t * 0.35 + i / 3) % 1;
      this.set(this.zzz[i], "opacity", f(p.zzz * Math.sin(Math.PI * ph)));
      this.set(this.zzz[i], "transform", `translate(${f(36 + ph * 26 + Math.sin(ph * 6) * 4)} ${f(-122 - ph * 36)})`);
    }
    this.sparkles.forEach((sp, i) => {
      const k = p.sparkle * (0.5 + 0.5 * Math.sin(t * 5 + i * 2.1));
      this.set(sp.el, "opacity", f(k));
      this.set(sp.el, "transform", `${sp.base} scale(${f(0.6 + 0.5 * k)}) rotate(${f(t * 40 + i * 30)})`);
    });
  }

  dispose() { this.svg.remove(); this.cache.clear(); }
}
