import { CHANNELS, EMOTIONS, type ActionName, type ActionResult, type Channel, type Emotion, type PartialPose, type Pose, type Slot } from "./types";
import { NEUTRAL, clamp, copyPose, damp, lerp, makePose, noise1, tauOf } from "./pose";
import { EMOTION_DEFS, type EmotionDef } from "./emotions";
import { ACTION_DEFS, type ActionDef } from "./actions";

/*
 * Layered animation. Every frame the target pose is rebuilt from scratch:
 *
 *   neutral → emotion blend → idle motion (breath, float, sway) → gaze
 *     → actions by priority (each owns body-part slots) → press / speech
 *
 * then every channel eases toward the target with its own time constant, so
 * switching anything never jumps. Blinks are applied last, on top.
 */

interface Running {
  name: ActionName; def: ActionDef; priority: number; t: number; dur: number; speed: number;
  seed: number; weight: number; fading: boolean; fadeLeft: number; fadeLen: number;
  dir: { x: number; y: number }; resolve: (r: ActionResult) => void; result: ActionResult;
}

type Mood = Omit<EmotionDef, "pose" | "enter" | "ambient">;
export interface PlayArgs { priority?: number; loops?: number; speed?: number; dir?: { x: number; y: number }; wait?: number }

export class Animator {
  readonly pose: Pose = makePose();
  private target: Pose = makePose();
  private weights: Record<Emotion, number> = Object.fromEntries(EMOTIONS.map((e) => [e, e === "neutral" ? 1 : 0])) as Record<Emotion, number>;
  emotion: Emotion = "neutral";
  private intensity = 1;
  mood: Mood = { tempo: 1, energy: 1, float: 1, gaze: 1, blinkEvery: 4 };
  private running: Running[] = [];
  private phase = 0;
  private time = 0;
  // gaze
  gazeDir: { x: number; y: number } | null = null;
  private gaze = { x: 0, y: 0, w: 0 };
  near = 0;
  pressed = false;
  idle = true;
  /** small random posture offset that changes now and then so the idle never looks frozen */
  private variant: PartialPose = {};
  private variantTarget: PartialPose = {};
  // blink
  private blinkIn = 1.5; private blinkT = -1; private blinkDouble = false;
  // speech
  speaking = false;
  voice = -1; // < 0: synthetic syllables
  private talkLevel = 0;

  setEmotion(e: Emotion, intensity = 1) {
    this.emotion = e; this.intensity = clamp(intensity, 0, 1);
  }

  private waiting: { name: ActionName; o: PlayArgs; left: number; resolve: (r: ActionResult) => void }[] = [];

  /**
   * Start an action. If a stronger action holds one of its body parts it is rejected,
   * or, with `wait`, it starts as soon as those parts are free (gives up after `wait` seconds).
   */
  play(name: ActionName, o: PlayArgs = {}): Promise<ActionResult> {
    const def = ACTION_DEFS[name];
    const priority = o.priority ?? 5;
    const slots = new Set(def.slots);
    const clash = this.running.filter((r) => !r.fading && r.def.slots.some((s) => slots.has(s)));
    if (clash.some((r) => r.priority > priority)) {
      if (!o.wait) return Promise.resolve("rejected");
      return new Promise((resolve) => this.waiting.push({ name, o, left: o.wait!, resolve }));
    }
    clash.forEach((r) => this.finish(r, "interrupted", 0.18));
    const loops = Math.max(1, o.loops ?? def.loops ?? 1);
    return new Promise((resolve) => {
      this.running.push({
        name, def, priority, t: 0, dur: def.length * loops, speed: o.speed ?? 1, seed: Math.random(),
        weight: 0, fading: false, fadeLeft: 0, fadeLen: 0, dir: o.dir ?? { x: 0.6, y: 0.1 }, resolve, result: "done",
      });
    });
  }

  stop(name?: ActionName) {
    this.running.filter((r) => !name || r.name === name).forEach((r) => this.finish(r, "interrupted", 0.2));
  }

  isBusy(slot?: Slot) {
    return this.running.some((r) => !r.fading && (!slot || r.def.slots.includes(slot)));
  }
  activeActions(): ActionName[] { return this.running.filter((r) => !r.fading).map((r) => r.name); }

  private finish(r: Running, result: ActionResult, fade: number) {
    if (r.fading) return;
    r.result = result; r.fading = true; r.fadeLeft = r.fadeLen = Math.max(0.01, fade);
  }

  /** Called on a timer by the behaviour layer: nudges the idle posture to something slightly different. */
  shiftPosture() {
    const pick = (a: number, b: number) => lerp(a, b, Math.random());
    this.variantTarget = {
      headRoll: pick(-0.06, 0.06), headYaw: pick(-0.08, 0.08), bodyLean: pick(-0.04, 0.04),
      armL_raise: pick(-0.25, 0.15), armL_elbow: pick(-0.2, 0.25), armR_raise: pick(-0.1, 0.25), armR_elbow: pick(0, 0.3),
      browL_y: pick(-0.1, 0.15), mouthSkew: pick(-0.1, 0.1),
    };
  }

  update(dt: number): Pose {
    dt = Math.min(dt, 0.05);
    this.time += dt;
    const T = this.target;
    copyPose(T, NEUTRAL);

    // 1. emotion blend (weights crossfade, so two moods mix during a change)
    let sum = 0;
    for (const e of EMOTIONS) {
      const goal = e === this.emotion ? 1 : 0;
      this.weights[e] = damp(this.weights[e], goal, 0.28, dt);
      sum += this.weights[e];
    }
    const m: Mood = { tempo: 0, energy: 0, float: 0, gaze: 0, blinkEvery: 0 };
    for (const e of EMOTIONS) {
      const w = this.weights[e] / (sum || 1);
      if (w < 1e-4) continue;
      const d = EMOTION_DEFS[e];
      const k = w * (e === this.emotion ? this.intensity : 1);
      for (const c in d.pose) T[c as Channel] += (d.pose[c as Channel]! - NEUTRAL[c as Channel]) * k;
      m.tempo += d.tempo * w; m.energy += d.energy * w; m.float += d.float * w; m.gaze += d.gaze * w; m.blinkEvery += d.blinkEvery * w;
    }
    this.mood = m;

    // 2. idle motion
    this.phase += dt * m.tempo;
    const ph = this.phase, en = m.energy * (this.idle ? 1 : 0.5);
    for (const c in this.variantTarget) {
      const k = c as Channel;
      this.variant[k] = damp(this.variant[k] ?? 0, this.idle ? this.variantTarget[k]! : 0, 1.2, dt);
      T[k] += this.variant[k]!;
    }
    T.breath = Math.sin(ph * Math.PI * 2 / 3.6) * en;
    T.bodyY += m.float * 0.022 * Math.sin(ph * Math.PI * 2 / 4.2) + 0.012 * m.float;
    T.bodyLean += 0.035 * en * noise1(ph * 0.35 + 3);
    T.bodyYaw += 0.05 * en * noise1(ph * 0.25 + 11);
    T.headYaw += 0.05 * en * noise1(ph * 0.3 + 7);
    T.headRoll += 0.035 * en * noise1(ph * 0.33 + 19);
    T.headPitch += 0.02 * en * Math.sin(ph * Math.PI * 2 / 3.6 + 1);
    T.armL_raise += 0.06 * en * Math.sin(ph * Math.PI * 2 / 3.1);
    T.armL_hand += 0.08 * en * Math.sin(ph * Math.PI * 2 / 2.3);
    T.armR_raise += 0.05 * en * Math.sin(ph * Math.PI * 2 / 3.7 + 2);
    T.hemSpeed = m.tempo;

    // 3. gaze toward a target (or away from it when shy)
    const g = this.gazeDir;
    const gw = g ? clamp(Math.abs(m.gaze), 0, 1) : 0;
    this.gaze.w = damp(this.gaze.w, gw, 0.25, dt);
    if (g) { this.gaze.x = damp(this.gaze.x, g.x, 0.08, dt); this.gaze.y = damp(this.gaze.y, g.y, 0.08, dt); }
    if (this.gaze.w > 0.001) {
      const s = m.gaze < 0 ? -1 : 1;
      const gx = clamp(this.gaze.x, -1, 1), gy = clamp(this.gaze.y, -1, 1);
      const px = s > 0 ? gx : -Math.sign(gx || 1) * 0.65, py = s > 0 ? gy : -0.5;
      T.pupilX = lerp(T.pupilX, clamp(px * 0.95, -1, 1), this.gaze.w);
      T.pupilY = lerp(T.pupilY, clamp(py * 0.8, -0.8, 0.9), this.gaze.w);
      T.headYaw += (s > 0 ? gx * 0.32 : -gx * 0.2) * this.gaze.w;
      T.headPitch += (s > 0 ? -gy * 0.16 : 0.08) * this.gaze.w;
    }
    // somebody close by: attention
    const n = this.near;
    T.lidU_R += 0.14 * n; T.lidU_L += 0.14 * n; T.bodyPitch += 0.06 * n; T.pupilSize += 0.06 * n; T.browL_y += 0.15 * n;

    // 4. actions, weakest first so the strongest has the last word
    this.running.sort((a, b) => a.priority - b.priority);
    for (const r of this.running) {
      r.t += dt * r.speed;
      if (r.fading) { r.fadeLeft -= dt; r.weight = damp(r.weight, 0, r.fadeLen / 3, dt); }
      else {
        r.weight = damp(r.weight, 1, r.def.fadeIn ?? 0.12, dt);
        if (r.t >= r.dur) this.finish(r, "done", r.def.fadeOut ?? 0.25);
      }
      const f = r.def.sample({ t: Math.min(r.t, r.dur), dur: r.dur, dir: r.dir, seed: r.seed });
      const w = r.weight;
      if (f.set) for (const c in f.set) T[c as Channel] = lerp(T[c as Channel], f.set[c as Channel]!, w);
      if (f.add) for (const c in f.add) T[c as Channel] += f.add[c as Channel]! * w;
    }
    this.running = this.running.filter((r) => {
      if (r.fading && r.fadeLeft <= 0) { r.resolve(r.result); return false; }
      return true;
    });
    // queued actions: start when free, give up when their wait runs out
    if (this.waiting.length) {
      const q = this.waiting; this.waiting = [];
      for (const w of q) {
        w.left -= dt;
        const pr = w.o.priority ?? 5, sl = ACTION_DEFS[w.name].slots;
        const blocked = this.running.some((r) => !r.fading && r.priority > pr && r.def.slots.some((s) => sl.includes(s)));
        if (!blocked) this.play(w.name, { ...w.o, wait: 0 }).then(w.resolve);
        else if (w.left <= 0) w.resolve("rejected");
        else this.waiting.push(w);
      }
    }

    // 5. pressed: a soft squish
    if (this.pressed) { T.squash -= 0.07; T.lidU_R -= 0.2; T.lidU_L -= 0.2; T.lidL_R += 0.25; T.lidL_L += 0.25; }

    // 6. speech: mouth follows the voice level, head and brows ride along
    const lvlGoal = this.speaking ? (this.voice >= 0 ? clamp(this.voice, 0, 1) : syllables(this.time)) : 0;
    this.talkLevel = damp(this.talkLevel, lvlGoal, 0.045, dt);
    if (this.talkLevel > 0.001) {
      const l = this.talkLevel;
      T.mouthOpen = Math.max(T.mouthOpen, l * 0.75);
      T.mouthWide += -0.15 * l;
      T.headPitch += 0.03 * l; T.browL_y += 0.12 * l; T.browR_y += 0.08 * l;
    }

    // 7. ease every channel toward the target
    const slow = 1 / Math.sqrt(clamp(m.tempo, 0.4, 2));
    for (const c of CHANNELS) this.pose[c] = damp(this.pose[c], T[c], tauOf(c) * slow, dt);

    // 8. blinks on top
    const b = this.blink(dt, m.blinkEvery);
    if (b > 0) {
      const p = this.pose;
      p.lidU_R = lerp(p.lidU_R, 0, b); p.lidU_L = lerp(p.lidU_L, 0, b);
      p.lidL_R = Math.max(p.lidL_R, 0.3 * b); p.lidL_L = Math.max(p.lidL_L, 0.3 * b);
    }
    return this.pose;
  }

  private blink(dt: number, every: number): number {
    const len = this.emotion === "sleepy" ? 0.34 : 0.15;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const u = this.blinkT / len;
      if (u >= 1) {
        this.blinkT = -1;
        if (this.blinkDouble) { this.blinkDouble = false; this.blinkIn = 0.12; }
        else this.blinkIn = Math.max(0.9, every * (0.4 + Math.random() * 1.2));
        return 0;
      }
      return Math.sin(u * Math.PI);
    }
    this.blinkIn -= dt;
    if (this.blinkIn <= 0) { this.blinkT = 0; this.blinkDouble = Math.random() < 0.18; }
    return 0;
  }
}

/** Fake speech rhythm: syllables of varying length and loudness with short pauses. */
function syllables(t: number) {
  const s = noise1(t * 7.5) * 0.5 + 0.5;
  const phrase = noise1(t * 0.9 + 5) > -0.55 ? 1 : 0.1;
  return clamp(Math.pow(s, 1.4) * 0.95, 0, 1) * phrase;
}
