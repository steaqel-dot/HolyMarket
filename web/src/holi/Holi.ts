// Holi 2D — the living character: layers emotion → idle → gaze → animations → speech → blink,
// smooths every channel, and redraws the SVG rig. One shared requestAnimationFrame for all
// instances; offscreen or hidden instances do no work.
import { ANIMATION_DEFS } from "./animations";
import { EMOTION_DEFS } from "./emotions";
import { NEUTRAL, clamp, copyPose, lerp, makePose, noise, tauOf } from "./pose";
import { HoliRig } from "./rig";
import {
  CHANNELS, type AnimationName, type Channel, type Emotion, type HoliCommand, type HoliEvent,
  type LookTarget, type PlayOptions, type PlayResult, type Pose, type StateDef, type StateName,
} from "./types";

// ---------------------------------------------------------------- shared ticker
type Tick = (dt: number, now: number) => void;
const ticks = new Set<Tick>();
let raf = 0, last = 0;
function loop(now: number) {
  const dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / 60);
  last = now;
  ticks.forEach((t) => t(dt, now / 1000));
  raf = ticks.size ? requestAnimationFrame(loop) : 0;
  if (!raf) last = 0;
}
function addTick(t: Tick) { ticks.add(t); if (!raf) raf = requestAnimationFrame(loop); }
function removeTick(t: Tick) { ticks.delete(t); }

// ---------------------------------------------------------------- states (for an AI to switch between)
export const STATE_DEFS: Record<string, StateDef> = {
  idle: { emotion: "neutral", talking: false, idle: true, look: "pointer" },
  listening: { emotion: "curious", talking: false, idle: false, look: "pointer" },
  thinking: { emotion: "thinking", talking: false, idle: true, animation: "think" },
  talking: { talking: true, idle: false, look: "front" },
  sleeping: { emotion: "sleepy", talking: false, idle: true },
  celebrating: { emotion: "excited", talking: false, idle: true, animation: "hello" },
};
export function defineState(name: string, def: StateDef) { STATE_DEFS[name] = def; }

export interface HoliOptions {
  emotion?: Emotion;
  /** Autonomous behaviour: blinks are always on; this adds ambient gestures and posture shifts. */
  idle?: boolean;
  /** React to taps and hover. */
  interactive?: boolean;
  look?: LookTarget;
  /** Simplified drawing for 16–40 px (thicker lines, fewer details). Auto when undefined. */
  compact?: boolean;
  /** Respect prefers-reduced-motion (default true). */
  respectReducedMotion?: boolean;
  label?: string;
}

interface Running {
  id: number; name: string; def: (typeof ANIMATION_DEFS)[string];
  t: number; loops: number; speed: number; priority: number; rnd: number;
  fading: boolean; fadeT: number; resolve: (r: PlayResult) => void;
}
interface Waiting { name: string; opts: PlayOptions; until: number; resolve: (r: PlayResult) => void }

export class Holi {
  readonly el: HTMLElement;
  private rig: HoliRig;
  private pose = makePose();
  private target = makePose();
  private emoFrom = makePose();
  private emoTo = makePose();
  private emoK = 1;
  private emotionName: Emotion = "neutral";
  private emoRevert: { name: Emotion; at: number } | null = null;
  private intensity = 1;
  private stateName: StateName = "idle";
  private running: Running[] = [];
  private waiting: Waiting[] = [];
  private seq = 0;
  private time = 0;
  private idle = true;
  private visible = true;
  private reduced = false;
  private talking = false;
  private voice = -1;
  private nextAmbient = 4;
  private lastAmbient = "";
  private posture = { rot: 0, faceX: 0, tilt: 0, until: 0 };
  private nextPosture = 6;
  private blinkAt = 2;
  private blinkT = -1;
  private blinkDouble = false;
  private look: LookTarget = "pointer";
  private pointer: { x: number; y: number; at: number } | null = null;
  private wander = { x: 0, y: 0, at: 0 };
  private rect: DOMRect | null = null;
  private rectAt = 0;
  private taps: number[] = [];
  private calmFor = 0;
  private acc = 0;
  private listeners = new Map<string, Set<(d?: unknown) => void>>();
  private io?: IntersectionObserver;
  private ro?: ResizeObserver;
  private disposed = false;
  private lastDriftRot = 0;
  private interactive: boolean;
  private compactOpt?: boolean;

  constructor(container: HTMLElement, opts: HoliOptions = {}) {
    this.el = container;
    this.interactive = opts.interactive ?? true;
    this.idle = opts.idle ?? true;
    this.look = opts.look ?? "pointer";
    this.compactOpt = opts.compact;
    this.rig = new HoliRig(container, opts.label);
    this.rig.svg.classList.add("holi");
    if (opts.respectReducedMotion ?? true) {
      const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
      this.reduced = !!mq?.matches;
      mq?.addEventListener?.("change", (e) => (this.reduced = e.matches));
    }
    this.setEmotion(opts.emotion ?? "neutral", { silent: true, instant: true });
    copyPose(this.pose, this.emoTo);
    this.rig.apply(this.pose, 0);

    this.io = new IntersectionObserver((es) => { this.visible = es[es.length - 1].isIntersecting; }, { rootMargin: "64px" });
    this.io.observe(container);
    this.ro = new ResizeObserver(() => { this.rect = null; this.updateCompact(); });
    this.ro.observe(container);
    this.updateCompact();

    if (this.interactive) {
      const svg = this.rig.svg;
      svg.style.cursor = "pointer";
      svg.addEventListener("pointerdown", this.onTap);
      svg.addEventListener("pointerenter", this.onEnter);
      svg.addEventListener("pointerleave", this.onLeave);
    }
    window.addEventListener("pointermove", this.onMove, { passive: true });
    window.addEventListener("scroll", this.dropRect, { passive: true, capture: true });
    addTick(this.tick);
    queueMicrotask(() => this.emit("ready"));
  }

  // ================================================================ public API

  /** Show an emotion. intensity 0..1 blends from neutral; duration (s) reverts to the previous emotion. */
  setEmotion(name: Emotion, o: { intensity?: number; duration?: number; silent?: boolean; instant?: boolean } = {}) {
    const def = EMOTION_DEFS[name];
    if (!def) { console.warn(`[holi] unknown emotion "${name}"`); return this; }
    if (o.duration) this.emoRevert = { name: this.emoRevert?.name ?? this.emotionName, at: this.time + o.duration };
    else this.emoRevert = null;
    const changed = name !== this.emotionName;
    copyPose(this.emoFrom, this.blendEmotion());
    this.intensity = clamp(o.intensity ?? 1);
    const to = makePose(def.pose);
    for (const c of CHANNELS) to[c] = lerp(NEUTRAL[c], to[c], this.intensity);
    this.emoTo = to;
    this.emoK = o.instant ? 1 : 0;
    this.emotionName = name;
    this.blinkAt = this.time + 0.4 + Math.random() * 1.5;
    this.nextAmbient = this.time + 3 + Math.random() * 3;
    if (changed && def.enter && !o.silent && !this.reduced) this.playAnimation(def.enter, { priority: 3 });
    if (changed) this.emit("emotion", name);
    return this;
  }
  get emotion() { return this.emotionName; }

  /** Play a gesture or reaction. Resolves when it ends. */
  playAnimation(name: AnimationName, o: PlayOptions = {}): Promise<PlayResult> {
    const def = ANIMATION_DEFS[name];
    if (!def) { console.warn(`[holi] unknown animation "${name}"`); return Promise.resolve("rejected"); }
    const priority = o.priority ?? def.priority ?? 4;
    const top = this.running.filter((r) => !r.fading).reduce((m, r) => Math.max(m, r.priority), -1);
    return new Promise<PlayResult>((resolve) => {
      if (top > priority) {
        if (o.wait) this.waiting.push({ name, opts: { ...o, wait: 0 }, until: this.time + o.wait, resolve });
        else resolve("rejected");
        return;
      }
      for (const r of this.running) if (!r.fading) this.fadeOut(r, "interrupted");
      const run: Running = {
        id: ++this.seq, name, def, t: 0, loops: o.loops ?? 1, speed: o.speed ?? 1, priority,
        rnd: Math.random(), fading: false, fadeT: 0, resolve,
      };
      this.running.push(run);
      this.emit("animationstart", name);
    });
  }
  /** Alias kept short for AI tools. */
  play(name: AnimationName, o?: PlayOptions) { return this.playAnimation(name, o); }

  stopAnimation() { for (const r of this.running) if (!r.fading) this.fadeOut(r, "interrupted"); return this; }

  /** High-level state for an assistant: idle, listening, thinking, talking, sleeping, celebrating (extendable). */
  setState(name: StateName) {
    const s = STATE_DEFS[name];
    if (!s) { console.warn(`[holi] unknown state "${name}"`); return this; }
    this.stateName = name;
    if (s.emotion) this.setEmotion(s.emotion);
    if (s.idle !== undefined) this.setIdle(s.idle);
    if (s.look) this.lookAt(s.look);
    if (s.talking === true) this.startTalking();
    if (s.talking === false) this.stopTalking();
    if (s.animation) this.playAnimation(s.animation, { priority: 5 });
    this.emit("state", name);
    return this;
  }
  get state() { return this.stateName; }

  /** Back to calm neutral: stops gestures, speech, queued work. */
  reset() {
    this.waiting.forEach((w) => w.resolve("interrupted"));
    this.waiting = [];
    this.stopAnimation();
    this.stopTalking();
    this.idle = true;
    this.look = "pointer";
    this.emoRevert = null;
    this.stateName = "idle";
    this.setEmotion("neutral", { silent: true });
    this.emit("state", "idle");
    return this;
  }

  /** Where to look: "pointer", "front", "none", page coordinates {x,y}, or a DOM element. */
  lookAt(t: LookTarget) { this.look = t; return this; }

  /** Ambient behaviour on/off (blinking and breathing always stay). */
  setIdle(on: boolean) { this.idle = on; return this; }

  startTalking() { if (!this.talking) { this.talking = true; this.emit("talkstart"); } return this; }
  stopTalking() { if (this.talking) { this.talking = false; this.voice = -1; this.emit("talkend"); } return this; }
  /** Optional lip sync from real audio: 0..1. Pass -1 to go back to synthetic syllables. */
  setVoiceLevel(v: number) { this.voice = v; return this; }
  /** Talk for a time estimated from the text (no audio here, just the body). */
  say(text: string) {
    const secs = clamp(text.length / 14, 0.8, 12);
    this.startTalking();
    this.playAnimation("talk", { loops: Math.ceil(secs / 2.6), priority: 4 });
    window.setTimeout(() => this.stopTalking(), secs * 1000);
    return this;
  }

  /** One JSON entry point for a future AI assistant. */
  command(cmd: HoliCommand | HoliCommand[]) {
    for (const c of Array.isArray(cmd) ? cmd : [cmd]) {
      if (c.reset) this.reset();
      if (c.state) this.setState(c.state);
      if (c.emotion) this.setEmotion(c.emotion, { intensity: c.intensity, duration: c.emotionFor });
      if (c.idle !== undefined) this.setIdle(c.idle);
      if (c.look) this.lookAt(c.look);
      if (c.talk === true || c.talk === "start") this.startTalking();
      if (c.talk === false || c.talk === "stop") this.stopTalking();
      if (c.say) this.say(c.say);
      if (c.animation) this.playAnimation(c.animation, { loops: c.loops, priority: 6, wait: 4 });
    }
    return this;
  }

  getState() {
    return {
      emotion: this.emotionName, state: this.stateName, talking: this.talking, idle: this.idle,
      animations: this.running.filter((r) => !r.fading).map((r) => r.name),
      look: typeof this.look === "string" ? this.look : "target",
    };
  }

  on(ev: HoliEvent, cb: (d?: unknown) => void) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(cb);
    return () => this.listeners.get(ev)?.delete(cb);
  }

  destroy() {
    if (this.disposed) return;
    this.disposed = true;
    removeTick(this.tick);
    this.io?.disconnect();
    this.ro?.disconnect();
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("scroll", this.dropRect, { capture: true });
    this.running.forEach((r) => r.resolve("interrupted"));
    this.waiting.forEach((w) => w.resolve("interrupted"));
    this.rig.dispose();
    this.listeners.clear();
  }

  // ================================================================ internals

  private emit(ev: HoliEvent, d?: unknown) { this.listeners.get(ev)?.forEach((cb) => cb(d)); }

  private fadeOut(r: Running, result: PlayResult) {
    r.fading = true;
    r.fadeT = 0;
    r.resolve(result);
    this.emit("animationend", { animation: r.name, result });
  }

  private blendEmotion(): Pose {
    const out = makePose();
    const k = this.emoK * this.emoK * (3 - 2 * this.emoK);
    for (const c of CHANNELS) out[c] = lerp(this.emoFrom[c], this.emoTo[c], k);
    return out;
  }

  private updateCompact() {
    const w = this.el.clientWidth || 200;
    const compact = this.compactOpt ?? w < 44;
    this.rig.svg.classList.toggle("holi--compact", compact);
  }

  private dropRect = () => { this.rect = null; };
  private box() {
    if (!this.rect || this.time - this.rectAt > 0.5) { this.rect = this.rig.svg.getBoundingClientRect(); this.rectAt = this.time; }
    return this.rect;
  }

  private onMove = (e: PointerEvent) => { this.pointer = { x: e.clientX, y: e.clientY, at: this.time }; };
  private onEnter = () => {
    this.emit("hoverstart");
    if (!this.running.length && !this.reduced) this.playAnimation("notice", { priority: 2 });
  };
  private onLeave = () => { this.emit("hoverend"); };
  private onTap = () => {
    const now = this.time;
    this.taps = this.taps.filter((t) => now - t < 2.2);
    this.taps.push(now);
    const n = this.taps.length;
    this.emit("tap", n);
    try { (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred(s: string): void } } } }).Telegram?.WebApp?.HapticFeedback?.impactOccurred(n > 3 ? "medium" : "light"); } catch { /* not in Telegram */ }
    if (n >= 5) { this.setEmotion("embarrassed", { duration: 4 }); this.taps = []; return; }
    const pick = ["giggle", "jump", "surprise", "hello"][(n - 1) % 4];
    this.playAnimation(pick, { priority: 5 });
  };

  /** Gaze direction in -1..1 from the current look target. */
  private gaze(): { x: number; y: number; near: number } | null {
    let px: number, py: number;
    const t = this.look;
    if (t === "none") return null;
    if (t === "front") return { x: 0, y: 0, near: 0 };
    if (t === "pointer") {
      if (!this.pointer || this.time - this.pointer.at > 2.5) return null;
      px = this.pointer.x; py = this.pointer.y;
    } else if (t instanceof Element) {
      const r = t.getBoundingClientRect(); px = r.left + r.width / 2; py = r.top + r.height / 2;
    } else { px = t.x; py = t.y; }
    const b = this.box();
    const cx = b.left + b.width / 2, cy = b.top + b.height * 0.4;
    const dx = px - cx, dy = py - cy;
    const reach = Math.max(160, b.width * 1.4);
    const dist = Math.hypot(dx, dy);
    return { x: clamp(dx / reach, -1, 1), y: clamp(dy / reach, -1, 1), near: clamp(1 - dist / (b.width * 1.2)) };
  }

  private tick: Tick = (dt) => {
    if (this.disposed || !this.visible) return;
    this.time += dt;
    // calm frames (nothing but breathing) render at ~30 fps to save battery
    const calm = !this.running.length && !this.talking && this.emoK >= 1 && this.blinkT < 0 &&
      (!this.pointer || this.time - this.pointer.at > 1);
    this.calmFor = calm ? this.calmFor + dt : 0;
    this.acc += dt;
    if (this.calmFor > 0.5 && this.acc < 1 / 30) return;
    const step = this.acc;
    this.acc = 0;
    this.update(step);
    this.rig.apply(this.pose, this.time);
  };

  private update(dt: number) {
    const T = this.time, p = this.target;
    const def = EMOTION_DEFS[this.emotionName];

    // 1. emotion (crossfade)
    if (this.emoK < 1) this.emoK = Math.min(1, this.emoK + dt / 0.45);
    if (this.emoRevert && T >= this.emoRevert.at) { const n = this.emoRevert.name; this.emoRevert = null; this.setEmotion(n); }
    copyPose(p, this.blendEmotion());

    // 2. idle life: breathing, floating, sway, hem
    const motion = this.reduced ? 0 : 1;
    const tempo = p.tempo, fl = p.float * motion;
    const br = Math.sin(T * 2.1 * Math.min(tempo, 1.3));
    p.sy += 0.018 * br * motion;
    p.sx -= 0.011 * br * motion;
    p.y += (-5 * Math.sin(T * 1.6 * tempo) - 1.5 * Math.sin(T * 0.7)) * fl;
    p.rot += 1.6 * noise(T * 0.5 * tempo, 1) * fl;
    p.x += 1.5 * noise(T * 0.3, 4) * fl;
    p.armL += 5 * Math.sin(T * 1.6 * tempo + 0.6) * fl;
    p.armR += 5 * Math.sin(T * 1.6 * tempo + 1.4) * fl;
    p.hem *= motion;

    // posture shifts so he never freezes in one pose
    if (this.idle && T > this.nextPosture) {
      this.nextPosture = T + 6 + Math.random() * 9;
      this.posture = { rot: (Math.random() - 0.5) * 4, faceX: (Math.random() - 0.5) * 6, tilt: (Math.random() - 0.5) * 6, until: T + 3 + Math.random() * 4 };
    }
    if (T < this.posture.until) { p.rot += this.posture.rot * motion; p.faceX += this.posture.faceX * motion; p.tilt += this.posture.tilt * motion; }

    // 3. gaze / proximity
    const g = this.gaze();
    if (g) {
      p.lookX = lerp(p.lookX, g.x, 0.85);
      p.lookY = lerp(p.lookY, g.y, 0.85);
      p.faceX += g.x * 6;
      p.faceY += g.y * 2.5;
      p.tilt += g.x * 3;
      p.rot += g.x * 2 * g.near;
      p.browLY -= 3 * g.near; p.browRY -= 3 * g.near;
      p.eyeScale += 0.04 * g.near;
    } else if (this.look === "pointer") {
      if (T > this.wander.at) this.wander = { x: (Math.random() - 0.5) * 1.1, y: (Math.random() - 0.6) * 0.6, at: T + 1.5 + Math.random() * 3 };
      p.lookX += this.wander.x * 0.6; p.lookY += this.wander.y * 0.5;
      p.faceX += this.wander.x * 3;
    }

    // 4. ambient animations (never the same twice in a row)
    if (this.idle && !this.reduced && T > this.nextAmbient && !this.running.length && !this.talking) {
      const list = (def.ambient ?? []).filter((a) => a !== this.lastAmbient);
      const [a, b] = def.every ?? [7, 13];
      this.nextAmbient = T + a + Math.random() * (b - a);
      if (list.length) { const n = list[Math.floor(Math.random() * list.length)]; this.lastAmbient = n; this.playAnimation(n, { priority: 1 }); }
    }
    // queued animations
    if (this.waiting.length && !this.running.some((r) => !r.fading && r.priority > (this.waiting[0].opts.priority ?? 4))) {
      const w = this.waiting.shift()!;
      this.playAnimation(w.name, w.opts).then(w.resolve);
    }
    this.waiting = this.waiting.filter((w) => (T > w.until ? (w.resolve("rejected"), false) : true));

    // 5. animations by priority
    let talkByAnim = false;
    this.running.sort((a, b) => a.priority - b.priority);
    for (const r of this.running) {
      r.t += dt * r.speed;
      const d = r.def.duration;
      if (!r.fading && r.t >= d * r.loops) {
        if (r.loops === Infinity) r.t %= d; else this.fadeOut(r, "done");
      }
      const fi = r.def.fadeIn ?? 0.2, fo = r.def.fadeOut ?? 0.3;
      let w = Math.min(1, r.t / Math.max(0.01, fi));
      if (r.fading) { r.fadeT += dt; w *= 1 - Math.min(1, r.fadeT / fo); }
      const s = r.def.sample({ t: r.fading ? Math.min(r.t, d * r.loops) % d || d : r.t % d, d, rnd: r.rnd });
      if (s.talk && !r.fading) talkByAnim = true;
      if (s.set) for (const c in s.set) { const k = c as Channel; p[k] = lerp(p[k], s.set[k]!, w); }
      if (s.add) for (const c in s.add) { const k = c as Channel; p[k] += s.add[k]! * w; }
    }
    this.running = this.running.filter((r) => !(r.fading && r.fadeT >= (r.def.fadeOut ?? 0.3)));

    // 6. speech
    if (this.talking || talkByAnim) {
      const lvl = this.voice >= 0 ? this.voice : this.syllables(T);
      p.open = Math.max(p.open, lvl * 0.65);
      p.mouthW = lerp(p.mouthW, 0.75 + 0.35 * Math.sin(T * 7.3), 0.5);
      p.smile = Math.max(p.smile, 0.25);
      p.tongue = Math.max(p.tongue, 0.3);
      if (this.talking && !talkByAnim) { p.browLY -= 2 * Math.max(0, noise(T * 1.3, 7)); p.faceY += 1.2 * Math.sin(T * 5.2); p.tilt += 2.5 * noise(T * 0.8, 3); }
    }

    // hem drift: the bottom trails behind the body's sway (secondary motion)
    const rotVel = (p.rot - this.lastDriftRot) / Math.max(dt, 1e-3);
    this.lastDriftRot = p.rot;
    p.drift += clamp(-rotVel * 0.25, -6, 6) * motion;

    // 7. smooth everything
    for (const c of CHANNELS) {
      const k = 1 - Math.exp(-dt / tauOf(c));
      this.pose[c] += (p[c] - this.pose[c]) * k;
    }

    // 8. blink (applied after smoothing so it is crisp)
    if (this.blinkT < 0 && T > this.blinkAt) { this.blinkT = 0; this.blinkDouble = Math.random() < 0.2; }
    if (this.blinkT >= 0) {
      const dur = this.emotionName === "sleepy" ? 0.38 : 0.17;
      this.blinkT += dt;
      const k = this.blinkT / dur;
      const b = k < 0.5 ? k * 2 : 2 - k * 2;
      this.pose.lidL = Math.max(this.pose.lidL, clamp(b) * 1.0);
      this.pose.lidR = Math.max(this.pose.lidR, clamp(b) * 1.0);
      if (k >= 1) {
        if (this.blinkDouble) { this.blinkDouble = false; this.blinkT = -1; this.blinkAt = T + 0.12; }
        else { this.blinkT = -1; const m = def.blink ?? 4; this.blinkAt = T + m * (0.5 + Math.random()); }
      }
    }
  }

  /** Synthetic syllables 0..1 for talking without audio. */
  private syllables(t: number) {
    const s = Math.abs(Math.sin(t * 11.5) * 0.6 + Math.sin(t * 6.7 + 1) * 0.4);
    const pause = noise(t * 0.9, 11) > 0.55 ? 0.15 : 1;
    return clamp(s * pause * 1.1);
  }
}
