// Holi 2D — animations (gestures and reactions). Each is a procedural function of time
// that pulls some channels (set) and offsets others (add). Add new ones with defineAnimation().
import { bump, hold, ramp } from "./pose";
import type { AnimationDef } from "./types";

const TAU = Math.PI * 2;

export const ANIMATION_DEFS: Record<string, AnimationDef> = {
  wave: {
    duration: 2.0, fadeIn: 0.25, fadeOut: 0.35,
    sample: ({ t }) => ({
      set: { armR: 132 + 22 * Math.sin(t * 12.5), armRs: 1.15, lowL: 0.25, lowR: 0.25, smile: 0.95, open: 0.2 },
      add: { tilt: 5 * Math.sin(t * 3), rot: 2 * Math.sin(t * 3), browLY: -3, browRY: -3 },
    }),
  },
  hello: {
    duration: 2.4, fadeIn: 0.2, fadeOut: 0.4,
    sample: ({ t }) => ({
      set: { armR: 134 + 22 * Math.sin(t * 13), armRs: 1.12, armL: 50, lowL: 0.7, lowR: 0.7, smile: 1, open: 0.4, tongue: 0.6, blush: 0.4 },
      add: { y: -14 * bump(t, 0.05, 0.6), sy: 0.06 * bump(t, 0.05, 0.4) - 0.07 * bump(t, 0.55, 0.8), tilt: 6 * Math.sin(t * 2.6), browLY: -4, browRY: -4 },
    }),
  },
  jump: {
    duration: 1.15, fadeIn: 0.05, fadeOut: 0.2,
    sample: ({ t }) => {
      const pre = bump(t, 0, 0.24), air = bump(t, 0.2, 0.78), land = bump(t, 0.74, 1.0);
      return {
        set: { armL: 40 + 105 * air, armR: 40 + 105 * air, smile: 0.95, open: 0.15 + 0.4 * air, lidL: 0.02, lidR: 0.02, lowL: 0.2 * land, lowR: 0.2 * land },
        add: { y: -48 * air + 4 * pre, sy: -0.14 * pre + 0.1 * bump(t, 0.2, 0.5) - 0.12 * land, sx: 0.1 * pre - 0.06 * bump(t, 0.2, 0.5) + 0.09 * land, browLY: -5 * air, browRY: -5 * air, faceY: 3 * pre - 2 * air },
      };
    },
  },
  talk: {
    duration: 2.6, fadeIn: 0.3, fadeOut: 0.4,
    sample: ({ t, rnd }) => ({
      talk: true,
      add: {
        armR: 42 * Math.max(0, Math.sin(t * 2.4 + rnd * 3)),
        armL: 30 * Math.max(0, Math.sin(t * 2.4 + 2.2 + rnd * 3)),
        tilt: 4 * Math.sin(t * 1.7 + rnd), faceY: 1.4 * Math.sin(t * 3.1),
        browLY: -3 * Math.max(0, Math.sin(t * 1.9)), browRY: -3 * Math.max(0, Math.sin(t * 1.9 + 0.6)),
        rot: 1.5 * Math.sin(t * 1.3),
      },
    }),
  },
  stretch: {
    duration: 2.8, fadeIn: 0.2, fadeOut: 0.4,
    sample: ({ t }) => {
      const p = hold(t, 0, 0.7, 1.9, 2.7);
      return {
        set: { armL: 30 + 118 * p, armR: 30 + 118 * p, lidL: 0.14 + 0.86 * p, lidR: 0.14 + 0.86 * p, open: 0.45 * p, mouthW: 1 - 0.3 * p, smile: 0.4 - 0.4 * p },
        add: { sy: 0.13 * p, sx: -0.07 * p, y: -6 * p, armLs: 0.12 * p, armRs: 0.12 * p, armL: 3 * Math.sin(t * 22) * p, armR: 3 * Math.sin(t * 21) * p, browLY: -4 * p, browRY: -4 * p },
      };
    },
  },
  yawn: {
    duration: 2.9, fadeIn: 0.25, fadeOut: 0.45,
    sample: ({ t }) => {
      const p = hold(t, 0, 0.8, 1.8, 2.6);
      return {
        set: { open: 0.08 + 0.92 * p, mouthW: 0.95 - 0.3 * p, smile: -0.15 * p, tongue: 0.5, lidL: 0.3 + 0.62 * p, lidR: 0.3 + 0.62 * p, armR: 24 + 108 * p },
        add: { sy: 0.07 * p - 0.04 * bump(t, 1.9, 2.8), y: -4 * p, tilt: -7 * p, browLY: -6 * p, browRY: -6 * p, browTilt: 0.15 * p },
      };
    },
  },
  surprise: {
    duration: 1.5, fadeIn: 0.05, fadeOut: 0.55,
    sample: ({ t }) => ({
      set: { eyeScale: 1.22, lidL: 0, lidR: 0, lowL: 0, lowR: 0, pupil: 0.72, open: 0.9, mouthW: 0.6, smile: 0, armL: 128, armR: 128 },
      add: { y: -14 * bump(t, 0, 0.45), sy: 0.08 * bump(t, 0, 0.3), sx: -0.05 * bump(t, 0, 0.3), browLY: -6, browRY: -6 },
    }),
  },
  nod: {
    duration: 1.1, fadeIn: 0.1, fadeOut: 0.2,
    sample: ({ t }) => ({ add: { faceY: 5 * Math.sin((TAU * t) / 0.55) * (1 - ramp(t, 0.6, 1.1)), y: 1.5 * Math.sin((TAU * t) / 0.55), lookY: 0.2 * Math.sin((TAU * t) / 0.55) } }),
  },
  shake: {
    duration: 1.3, fadeIn: 0.1, fadeOut: 0.25,
    sample: ({ t }) => {
      const k = 1 - ramp(t, 0.7, 1.3);
      return { add: { faceX: 8 * Math.sin(TAU * 2.2 * t) * k, rot: 2.5 * Math.sin(TAU * 2.2 * t) * k, lookX: 0.35 * Math.sin(TAU * 2.2 * t - 0.4) * k } };
    },
  },
  lookAround: {
    duration: 3.4, fadeIn: 0.3, fadeOut: 0.5,
    sample: ({ t, rnd }) => {
      const s = rnd > 0.5 ? 1 : -1;
      const lx = s * (-0.85 * hold(t, 0.1, 0.5, 1.2, 1.6) + 0.85 * hold(t, 1.6, 2.0, 2.7, 3.2));
      return { set: { lookX: lx, lookY: -0.1 }, add: { faceX: 8 * lx, tilt: 4 * lx, rot: 1.5 * lx, browRY: -3 * Math.abs(lx) } };
    },
  },
  giggle: {
    duration: 1.6, fadeIn: 0.12, fadeOut: 0.35,
    sample: ({ t }) => ({
      set: { lowL: 0.7, lowR: 0.7, lidL: 0.12, lidR: 0.12, smile: 1, open: 0.32, tongue: 0.4, armL: 64, armR: 64, blush: 0.6 },
      add: { y: 2.4 * Math.sin(t * 30), rot: 2.2 * Math.sin(t * 14), tilt: 4 * Math.sin(t * 7), sy: 0.02 * Math.sin(t * 30) },
    }),
  },
  shrug: {
    duration: 1.8, fadeIn: 0.2, fadeOut: 0.4,
    sample: ({ t }) => {
      const p = hold(t, 0, 0.35, 1.2, 1.7);
      return {
        set: { armL: 24 + 78 * p, armR: 24 + 78 * p, smile: 0.4 - 0.45 * p, skew: 0.5 * p, mouthW: 1 - 0.3 * p, lookY: -0.2 * p, lookX: 0.2 * p },
        add: { browLY: -7 * p, browRY: -2 * p, faceY: -3 * p, tilt: 8 * p, sx: 0.03 * p, y: -3 * p },
      };
    },
  },
  think: {
    duration: 3.2, fadeIn: 0.35, fadeOut: 0.5,
    sample: ({ t }) => ({
      set: { lookX: 0.45, lookY: -0.8, armR: 150 + 5 * Math.sin(t * 2), lidL: 0.22, lidR: 0.18, smile: -0.12, skew: 0.65, mouthW: 0.55 },
      add: { browRY: -7, browLY: 1, tilt: -6 + 2 * Math.sin(t * 1.8), faceX: 4, faceY: 1.2 * Math.sin(t * 3.6) },
    }),
  },
  // internal: a quick "oh, hi" when the cursor comes close
  notice: {
    duration: 0.9, fadeIn: 0.08, fadeOut: 0.35, priority: 2,
    sample: ({ t }) => ({ add: { eyeScale: 0.08 * bump(t, 0, 0.9), browLY: -5 * bump(t, 0, 0.9), browRY: -5 * bump(t, 0, 0.9), y: -4 * bump(t, 0, 0.5) } }),
  },
};

export function defineAnimation(name: string, def: AnimationDef) { ANIMATION_DEFS[name] = def; }
