import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { HoliModel } from "./model";
import { Animator } from "./animator";
import { EMOTION_DEFS } from "./emotions";
import { shadowTexture } from "./textures";
import { clamp, damp } from "./pose";
import {
  ACTIONS, EMOTIONS, type ActionName, type ActionResult, type Emotion, type HoliCommand,
  type HoliEvent, type LookTarget, type PlayOptions,
} from "./types";

export interface HoliOptions {
  /** React to pointer and taps. Default true. */
  interactive?: boolean;
  /** Autonomous idle behaviour (glances, posture changes, ambient actions). Default true. */
  idle?: boolean;
  /** Initial gaze. Default "pointer". */
  look?: LookTarget;
  /** Max device pixel ratio. Default 2 (iPhones report 3; 2 looks the same and costs half). */
  maxPixelRatio?: number;
  /** Image shown if WebGL is not available. */
  fallbackSrc?: string;
  /** Respect prefers-reduced-motion (calmer idle, no autonomous actions). Default true. */
  respectReducedMotion?: boolean;
  /** Extra zoom: 1 frames the whole body with some air. */
  zoom?: number;
}

type Listener = (data?: unknown) => void;

/**
 * Holi — the HolyMarket mascot as a live 3D character.
 *
 *   const holi = new Holi(container);
 *   holi.setEmotion("happy");
 *   await holi.play("wave");
 *   holi.lookAt("pointer");
 *   holi.command({ emotion: "thinking", speak: "start" }); // what an AI layer will send
 */
export class Holi {
  readonly el: HTMLElement;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
  private model?: HoliModel;
  private anim = new Animator();
  private shadow?: THREE.Mesh;
  private raf = 0;
  private last = 0;
  private visible = true;
  private running = false;
  private disposed = false;
  private listeners = new Map<HoliEvent, Set<Listener>>();
  private opts: Required<Omit<HoliOptions, "fallbackSrc" | "look">> & Pick<HoliOptions, "fallbackSrc">;
  private ro?: ResizeObserver;
  private io?: IntersectionObserver;
  private cleanups: (() => void)[] = [];
  // gaze
  private look: LookTarget = "pointer";
  private pointer: { x: number; y: number; at: number } | null = null;
  private wander = { x: 0.4, y: 0, next: 0 };
  private hovering = false;
  // behaviour timers
  private nextAmbient = 4;
  private nextPosture = 6;
  private nextTalkGesture = 0;
  private recent: ActionName[] = [];
  private taps: number[] = [];
  private emotionTimer = 0;
  private reduced = false;
  // perf
  private dpr = 1;
  private frameTimes: number[] = [];
  private headWorld = new THREE.Vector3();
  private rect = { r: new DOMRect(), at: -1 };

  constructor(container: HTMLElement, options: HoliOptions = {}) {
    this.el = container;
    this.opts = {
      interactive: options.interactive ?? true,
      idle: options.idle ?? true,
      maxPixelRatio: options.maxPixelRatio ?? 2,
      respectReducedMotion: options.respectReducedMotion ?? true,
      zoom: options.zoom ?? 1,
      fallbackSrc: options.fallbackSrc,
    };
    this.look = options.look ?? "pointer";
    this.reduced = this.opts.respectReducedMotion && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.anim.idle = this.opts.idle && !this.reduced;

    let gl: THREE.WebGLRenderer;
    try {
      gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance", premultipliedAlpha: true });
    } catch {
      this.showFallback();
      return;
    }
    this.renderer = gl;
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.NeutralToneMapping;
    gl.toneMappingExposure = 0.86;
    gl.setClearColor(0x000000, 0);
    const c = gl.domElement;
    c.style.cssText = "display:block;width:100%;height:100%;touch-action:manipulation;-webkit-tap-highlight-color:transparent;outline:none";
    container.appendChild(c);

    this.setupScene();
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; this.syncLoop(); });
    this.io.observe(container);
    const onVis = () => this.syncLoop();
    document.addEventListener("visibilitychange", onVis);
    this.cleanups.push(() => document.removeEventListener("visibilitychange", onVis));
    c.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.running = false; cancelAnimationFrame(this.raf); });
    c.addEventListener("webglcontextrestored", () => this.syncLoop());
    if (this.opts.interactive) this.setupInput(c);

    this.running = false;
    this.syncLoop();
    queueMicrotask(() => this.emit("ready"));
  }

  // ================================================================ public API

  /** Show an emotion. intensity 0..1. With `holdFor` (seconds) he eases back to neutral afterwards. */
  setEmotion(emotion: Emotion, opts: { intensity?: number; holdFor?: number; silent?: boolean } = {}) {
    if (!EMOTIONS.includes(emotion)) return;
    const changed = emotion !== this.anim.emotion;
    this.anim.setEmotion(emotion, opts.intensity ?? 1);
    this.emotionTimer = opts.holdFor ?? 0;
    if (changed) {
      const enter = EMOTION_DEFS[emotion].enter;
      if (enter && !opts.silent) void this.play(enter, { priority: 4 });
      this.emit("emotion", emotion);
    }
  }
  get emotion(): Emotion { return this.anim.emotion; }

  /** Run an action. Resolves when it ends: "done", "interrupted" (something stronger took over) or "rejected". */
  play(action: ActionName, opts: PlayOptions = {}): Promise<ActionResult> {
    if (!ACTIONS.includes(action)) return Promise.resolve("rejected");
    const dir = opts.target ? this.dirTo(opts.target) : this.dirTo(this.look === "none" ? "camera" : this.look);
    this.emit("actionstart", action);
    return this.anim.play(action, { priority: opts.priority, loops: opts.loops, speed: opts.speed, wait: opts.wait, dir }).then((r) => {
      this.emit("actionend", { action, result: r });
      return r;
    });
  }
  stop(action?: ActionName) { this.anim.stop(action); }

  /** Where to look: "pointer", "camera", "none", a viewport point {x,y} or a DOM element. */
  lookAt(target: LookTarget) { this.look = target; }

  /** Autonomous idle behaviour on / off. Breathing and blinking always continue. */
  setIdle(on: boolean) { this.anim.idle = on && !this.reduced; this.opts.idle = on; }

  /** Speech hooks for a future voice / AI layer. */
  startSpeaking() { if (!this.anim.speaking) { this.anim.speaking = true; this.nextTalkGesture = 0.6; this.emit("speakstart"); } }
  stopSpeaking() { if (this.anim.speaking) { this.anim.speaking = false; this.anim.voice = -1; this.emit("speakend"); } }
  /** Lip-sync level 0..1 (e.g. from TTS audio amplitude). Pass a negative value for built-in syllables. */
  setVoiceLevel(level: number) { this.anim.voice = level; }

  /**
   * One entry point for any controller, including a future AI assistant.
   * Accepts a single command or a list (applied in order, actions awaited).
   */
  async command(cmd: HoliCommand | HoliCommand[]): Promise<void> {
    const list = Array.isArray(cmd) ? cmd : [cmd];
    for (const c of list) {
      if (c.idle !== undefined) this.setIdle(c.idle);
      if (c.look) this.lookAt(c.look === "reset" ? "pointer" : c.look);
      if (c.emotion) this.setEmotion(c.emotion, { intensity: c.intensity, holdFor: c.emotionFor, silent: !!c.action });
      if (c.speak === "start") this.startSpeaking();
      if (c.speak === "stop") this.stopSpeaking();
      if (c.voice !== undefined) this.setVoiceLevel(c.voice);
      if (c.action) await this.play(c.action, { priority: 6, wait: 4, ...c.actionOptions });
    }
  }

  on(ev: HoliEvent, fn: Listener) {
    if (!this.listeners.has(ev)) this.listeners.set(ev, new Set());
    this.listeners.get(ev)!.add(fn);
    return () => this.listeners.get(ev)?.delete(fn);
  }

  /** Current state, handy for debugging and for an AI layer to know what Holi is doing. */
  state() {
    return {
      emotion: this.anim.emotion, actions: this.anim.activeActions(), speaking: this.anim.speaking,
      idle: this.anim.idle, look: typeof this.look === "string" ? this.look : "target", pixelRatio: this.dpr,
    };
  }

  pause() { this.running = false; cancelAnimationFrame(this.raf); }
  resume() { this.syncLoop(); }

  dispose() {
    this.disposed = true;
    this.pause();
    this.ro?.disconnect(); this.io?.disconnect();
    this.cleanups.forEach((f) => f());
    this.model?.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && o.parent === this.scene) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    });
    this.scene.environment?.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement.remove();
    this.listeners.clear();
  }

  // ================================================================ setup

  private setupScene() {
    const gl = this.renderer!;
    const pm = new THREE.PMREMGenerator(gl);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.32;
    pm.dispose();

    const hemi = new THREE.HemisphereLight(0xf4efff, 0x6f5aa0, 0.7);
    const key = new THREE.DirectionalLight(0xfff4ea, 1.55); key.position.set(-1.6, 2.4, 2.2);
    const rim = new THREE.DirectionalLight(0xd6e6ff, 1.6); rim.position.set(2.2, 1.2, -1.6);
    const fill = new THREE.DirectionalLight(0xe9e0ff, 0.45); fill.position.set(1.8, 0.2, 2.4);
    this.scene.add(hemi, key, rim, fill);

    const model = new HoliModel();
    this.model = model;
    model.root.rotation.y = -0.28; // the approved three-quarter view
    this.scene.add(model.root);

    const sh = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.34), new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.55 }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = -0.17;
    this.shadow = sh;
    this.scene.add(sh);
  }

  private resize() {
    const r = this.renderer; if (!r) return;
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.dpr = Math.min(this.opts.maxPixelRatio, window.devicePixelRatio || 1);
    r.setPixelRatio(this.dpr);
    r.setSize(w, h, false);
    const aspect = w / h;
    this.camera.aspect = aspect;
    // frame the body (about 1.45 tall with raised arms and float, 1.35 wide)
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const needH = 1.42 / this.opts.zoom, needW = 1.4 / this.opts.zoom;
    const dist = Math.max(needH / 2 / Math.tan(fov / 2), needW / 2 / (Math.tan(fov / 2) * aspect));
    this.camera.position.set(0, 0.5, dist + 0.25);
    this.camera.lookAt(0, 0.5, 0);
    this.camera.updateProjectionMatrix();
  }

  private setupInput(c: HTMLCanvasElement) {
    const ray = new THREE.Raycaster();
    const hitTest = (x: number, y: number) => {
      const r = c.getBoundingClientRect();
      const v = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(v, this.camera);
      return !!(this.model && ray.intersectObject(this.model.hit, false).length);
    };
    const move = (e: PointerEvent) => {
      this.pointer = { x: e.clientX, y: e.clientY, at: performance.now() };
      const over = hitTest(e.clientX, e.clientY);
      if (over !== this.hovering) {
        this.hovering = over;
        c.style.cursor = over ? "pointer" : "";
        this.emit(over ? "hoverstart" : "hoverend");
        if (over && !this.anim.isBusy("face")) void this.anim.play("lookAround", { priority: 1, speed: 2.2, dir: { x: 0, y: 0 } }).catch(() => 0);
      }
    };
    const down = (e: PointerEvent) => {
      if (!hitTest(e.clientX, e.clientY)) return;
      this.anim.pressed = true;
      this.pointer = { x: e.clientX, y: e.clientY, at: performance.now() };
    };
    const up = (e: PointerEvent) => {
      if (!this.anim.pressed) return;
      this.anim.pressed = false;
      if (hitTest(e.clientX, e.clientY)) this.onTap();
    };
    const leave = () => { this.anim.pressed = false; if (this.hovering) { this.hovering = false; this.emit("hoverend"); } };
    window.addEventListener("pointermove", move, { passive: true });
    c.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    c.addEventListener("pointerleave", leave);
    this.cleanups.push(() => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      c.removeEventListener("pointerdown", down); c.removeEventListener("pointerleave", leave);
    });
  }

  /** Taps: one → giggle, two quickly → happy wave, more → confused, then shy. Never the same twice in a row. */
  private onTap() {
    const now = performance.now();
    this.taps = this.taps.filter((t) => now - t < 2500);
    this.taps.push(now);
    const n = this.taps.length;
    this.emit("tap", n);
    this.tg("light");
    if (n >= 6) { this.setEmotion("shy", { holdFor: 3.5, silent: true }); void this.play("shake", { priority: 8 }); return; }
    if (n >= 4) { this.setEmotion("confused", { holdFor: 3, silent: true }); void this.play("shrug", { priority: 8 }); return; }
    const options: ActionName[] = n === 1 ? ["giggle", "jump", "hello"] : ["surprise", "wave", "giggle"];
    const pick = this.pickFresh(options);
    if (pick === "surprise") this.setEmotion("surprised", { holdFor: 1.4, silent: true });
    else if (n === 1 && this.anim.emotion === "neutral") this.setEmotion("happy", { holdFor: 2.5, silent: true });
    void this.play(pick, { priority: 8 });
  }

  private tg(kind: "light") {
    try {
      (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred(s: string): void } } } })
        .Telegram?.WebApp?.HapticFeedback?.impactOccurred(kind);
    } catch { /* not in Telegram */ }
  }

  private pickFresh(list: ActionName[]): ActionName {
    const fresh = list.filter((a) => !this.recent.includes(a));
    const pick = (fresh.length ? fresh : list)[Math.floor(Math.random() * (fresh.length || list.length))];
    this.recent = [pick, ...this.recent].slice(0, 2);
    return pick;
  }

  // ================================================================ loop

  private syncLoop() {
    const should = !this.disposed && !!this.renderer && this.visible && document.visibilityState !== "hidden";
    if (should && !this.running) {
      this.running = true; this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!should && this.running) { this.running = false; cancelAnimationFrame(this.raf); }
  }

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.tick(dt);
    this.renderer!.render(this.scene, this.camera);
    this.adapt(dt);
  };

  private tick(dt: number) {
    const a = this.anim, m = this.model!;
    // emotion hold timer
    if (this.emotionTimer > 0) { this.emotionTimer -= dt; if (this.emotionTimer <= 0) this.setEmotion("neutral", { silent: true }); }

    // gaze direction
    a.gazeDir = this.gazeDir(dt);
    // proximity of the pointer
    let near = 0;
    if (this.pointer && this.opts.interactive && performance.now() - this.pointer.at < 4000) {
      const r = this.box();
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.45;
      const d = Math.hypot(this.pointer.x - cx, this.pointer.y - cy) / Math.max(120, Math.min(r.width, r.height));
      near = clamp(1.1 - d, 0, 1);
    }
    a.near = damp(a.near, near, 0.3, dt);

    // autonomy
    if (a.idle) {
      this.nextPosture -= dt;
      if (this.nextPosture <= 0) { a.shiftPosture(); this.nextPosture = 6 + Math.random() * 9; }
      this.nextAmbient -= dt * a.mood.energy;
      if (this.nextAmbient <= 0) {
        this.nextAmbient = 5 + Math.random() * 7;
        if (!a.isBusy() && !a.speaking) {
          const amb = EMOTION_DEFS[a.emotion].ambient;
          if (amb.length) void this.play(this.pickFresh(amb), { priority: 1 });
        }
      }
    }
    if (a.speaking) {
      this.nextTalkGesture -= dt;
      if (this.nextTalkGesture <= 0) {
        this.nextTalkGesture = 1.4 + Math.random() * 2.2;
        if (!a.isBusy("armR")) void this.play(Math.random() < 0.75 ? "talk" : "nod", { priority: 2 });
      }
    }

    const p = a.update(dt);
    m.apply(p, dt);
    if (this.shadow) {
      const lift = clamp(p.bodyY / 0.3, 0, 1);
      this.shadow.scale.setScalar(1 - lift * 0.35);
      (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.55 - lift * 0.3;
    }
  }

  /** Direction from Holi's head to the current look target, roughly -1..1. */
  private gazeDir(dt: number): { x: number; y: number } | null {
    let t: LookTarget = this.look;
    if (t === "pointer" && (!this.pointer || performance.now() - this.pointer.at > 3500)) t = "none";
    if (t === "none") {
      if (!this.anim.idle) return null;
      this.wander.next -= dt;
      if (this.wander.next <= 0) {
        // mostly the signature side glance, sometimes somewhere else, sometimes at the user
        const r = Math.random();
        if (r < 0.5) { this.wander.x = 0.45; this.wander.y = 0.05; }
        else if (r < 0.75) { this.wander.x = 0.1; this.wander.y = 0; }
        else { this.wander.x = (Math.random() * 2 - 1) * 0.8; this.wander.y = (Math.random() * 2 - 1) * 0.4; }
        this.wander.next = 1.5 + Math.random() * 3.5;
      }
      return { x: this.wander.x, y: this.wander.y };
    }
    return this.dirTo(t);
  }

  private dirTo(t: LookTarget): { x: number; y: number } {
    if (t === "camera" || t === "none") return { x: 0.28, y: 0.05 }; // face is turned a little, so the user is slightly to his left
    let px: number, py: number;
    if (t === "pointer") { if (!this.pointer) return { x: 0.28, y: 0.05 }; px = this.pointer.x; py = this.pointer.y; }
    else if (t instanceof Element) { const r = t.getBoundingClientRect(); px = r.left + r.width / 2; py = r.top + r.height / 2; }
    else { px = t.x; py = t.y; }
    // head position on screen
    const rc = this.box();
    if (this.model) {
      this.model.bones.head.getWorldPosition(this.headWorld);
      this.headWorld.y += 0.18;
      const v = this.headWorld.project(this.camera);
      const hx = rc.left + (v.x * 0.5 + 0.5) * rc.width, hy = rc.top + (-v.y * 0.5 + 0.5) * rc.height;
      const s = Math.max(160, Math.min(rc.width, rc.height) * 0.9);
      return { x: clamp((px - hx) / s + 0.28, -1.2, 1.2), y: clamp(-(py - hy) / s, -1, 1) };
    }
    return { x: 0, y: 0 };
  }

  /** Drop the resolution a notch if frames are slow (old phones), never below 1. */
  private adapt(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((s, v) => s + v, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    if (avg > 0.024 && this.dpr > 1) {
      this.dpr = Math.max(1, this.dpr - 0.25);
      this.renderer!.setPixelRatio(this.dpr);
      this.renderer!.setSize(this.el.clientWidth, this.el.clientHeight, false);
    }
  }

  private showFallback() {
    this.emit("fallback");
    if (!this.opts.fallbackSrc) return;
    const img = document.createElement("img");
    img.src = this.opts.fallbackSrc; img.alt = "Холи";
    img.style.cssText = "width:100%;height:100%;object-fit:contain";
    this.el.appendChild(img);
  }

  /** Container rect, re-read at most every 200 ms (layout reads are not free on phones). */
  private box(): DOMRect {
    const now = performance.now();
    if (now - this.rect.at > 200) { this.rect.r = this.el.getBoundingClientRect(); this.rect.at = now; }
    return this.rect.r;
  }

  private emit(ev: HoliEvent, data?: unknown) { this.listeners.get(ev)?.forEach((f) => f(data)); }
}
