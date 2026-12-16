import { CHANNELS, type Channel, type PartialPose, type Pose } from "./types";

/** The resting look of Holi. Every emotion is a set of offsets from here. */
export const NEUTRAL: Pose = {
  x: 0, y: 0, rot: 0, sx: 1, sy: 1, hem: 1, hemSpeed: 1, drift: 0, float: 1, tempo: 1,
  faceX: 0, faceY: 0, tilt: 0,
  // the reference: heavy half-lowered lids, a sideways glance, a small lopsided smirk
  lookX: 0.8, lookY: 0.15, pupil: 1, eyeScale: 1, lidL: 0.27, lidR: 0.3, lidTilt: 0, lowL: 0.04, lowR: 0.04,
  browLY: 0, browRY: -1, browTilt: 0,
  smile: 0.9, open: 0.07, mouthW: 1, skew: 0.1, tongue: 0,
  // left hand low at the side, right hand raised in a lazy "hi"
  armL: 36, armR: 152, armLs: 1, armRs: 1,
  blush: 0, sweat: 0, zzz: 0, sparkle: 0,
};

export const makePose = (p: PartialPose = {}): Pose => ({ ...NEUTRAL, ...p });
export const copyPose = (to: Pose, from: Pose) => { for (const c of CHANNELS) to[c] = from[c]; return to; };

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smooth = (k: number) => { k = clamp(k); return k * k * (3 - 2 * k); };

/** 0 → 1 → 0 bell between a and b. */
export const bump = (t: number, a: number, b: number) => (t <= a || t >= b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a)));
/** Smooth 0 → 1 between a and b. */
export const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
/** Up over [a,b], hold, down over [c,d]. */
export const hold = (t: number, a: number, b: number, c: number, d: number) => ramp(t, a, b) * (1 - ramp(t, c, d));

/** Cheap smooth 1D noise, roughly -1..1. */
export const noise = (t: number, s = 0) =>
  (Math.sin(t * 1.0 + s) * 0.5 + Math.sin(t * 2.31 + s * 1.7) * 0.3 + Math.sin(t * 4.13 + s * 2.9) * 0.2);

/** How fast each channel follows its target (seconds). Smaller = snappier. */
export function tauOf(c: Channel): number {
  switch (c) {
    case "lidL": case "lidR": return 0.035;
    case "lookX": case "lookY": case "pupil": return 0.07;
    case "open": case "mouthW": return 0.06;
    case "smile": case "skew": case "tongue": case "lowL": case "lowR": case "lidTilt": return 0.09;
    case "browLY": case "browRY": case "browTilt": case "eyeScale": return 0.09;
    case "armL": case "armR": case "armLs": case "armRs": return 0.1;
    case "y": case "sx": case "sy": return 0.06;
    case "faceX": case "faceY": case "tilt": return 0.13;
    case "blush": case "sweat": case "zzz": case "sparkle": return 0.3;
    default: return 0.16;
  }
}
