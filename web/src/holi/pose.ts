import { CHANNELS, type Channel, type PartialPose, type Pose } from "./types";

/** The approved look: sly half-lowered lids, side glance, small smirk, right hand raised. */
export const NEUTRAL: Pose = {
  bodyY: 0, bodyLean: 0.07, bodyPitch: 0, bodyYaw: 0, squash: 0, breath: 0, hemAmp: 1, hemSpeed: 1,
  headYaw: 0, headPitch: 0, headRoll: 0.05,
  armR_raise: 1.3, armR_fwd: 0.35, armR_elbow: -0.2, armR_hand: 0,
  armL_raise: 1.5, armL_fwd: 0.3, armL_elbow: 1.3, armL_hand: 0,
  lidU_R: 0.6, lidU_L: 0.62, lidL_R: 0.05, lidL_L: 0.05,
  pupilX: 0.45, pupilY: 0.05, pupilSize: 1, eyeScale: 1,
  browR_y: 0, browL_y: 0.15, browR_tilt: 0, browL_tilt: 0,
  mouthSmile: 0.55, mouthOpen: 0, mouthWide: 1, mouthSkew: 0.35,
};

export function makePose(src: PartialPose = {}): Pose {
  const p = { ...NEUTRAL };
  for (const k in src) p[k as Channel] = src[k as Channel]!;
  return p;
}

export function copyPose(dst: Pose, src: Pose) {
  for (const c of CHANNELS) dst[c] = src[c];
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
/** Frame-rate independent exponential approach. tau = time to cover ~63%. */
export const damp = (cur: number, target: number, tau: number, dt: number) =>
  tau <= 0 ? target : target + (cur - target) * Math.exp(-dt / tau);

/** Smooth 1D value noise, deterministic, cheap. */
export function noise1(x: number) {
  const i = Math.floor(x), f = x - i;
  const h = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const u = f * f * (3 - 2 * f);
  return lerp(h(i), h(i + 1), u) * 2 - 1;
}

/** How quickly each channel follows its target (seconds). Faces are quick, the body is heavy. */
export function tauOf(c: Channel): number {
  if (c.startsWith("lid") || c.startsWith("pupil")) return 0.05;
  if (c.startsWith("brow") || c.startsWith("mouth") || c === "eyeScale") return 0.08;
  if (c.startsWith("arm")) return 0.09;
  if (c.startsWith("head")) return 0.14;
  if (c === "squash" || c === "bodyY") return 0.06;
  return 0.18;
}
