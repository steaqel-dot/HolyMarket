import type { ActionName, PartialPose, Slot } from "./types";
import { smooth } from "./pose";

/** What an action receives every frame. */
export interface ActionCtx {
  /** Seconds since the action started (already scaled by speed). */
  t: number;
  /** Total length of the action in seconds (all loops). */
  dur: number;
  /** Direction to the target relative to Holi's head, roughly -1..1 (x right, y up). */
  dir: { x: number; y: number };
  /** Stable per-run random 0..1 (so a gesture can vary between runs). */
  seed: number;
}

/** An action sets channels (override) and/or nudges them (add). */
export interface ActionFrame { set?: PartialPose; add?: PartialPose }

export interface ActionDef {
  /** Length of one loop, seconds. */
  length: number;
  slots: Slot[];
  loops?: number;
  fadeIn?: number;
  fadeOut?: number;
  sample(c: ActionCtx): ActionFrame;
}

const TAU = Math.PI * 2;
/** 0→1→0 bump over [a, b] of t. */
const bump = (t: number, a: number, b: number) => (t <= a || t >= b ? 0 : Math.sin(((t - a) / (b - a)) * Math.PI));
/** 0 → 1 ramp over [a, b]. */
const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
/** Hold 1 between rise and fall. */
const hold = (t: number, a: number, b: number, c: number, d: number) => ramp(t, a, b) * (1 - ramp(t, c, d));

export const ACTION_DEFS: Record<ActionName, ActionDef> = {
  wave: {
    length: 1.7, slots: ["armL"],
    sample: ({ t, dur }) => {
      const up = hold(t, 0, 0.3, dur - 0.3, dur);
      return {
        set: { armL_raise: 1.65, armL_fwd: 0.3, armL_elbow: 1.35, armL_hand: Math.sin(t * TAU * 2.2) * 0.6 * up },
        add: { headRoll: 0.05 * Math.sin(t * TAU * 1.1) * up, mouthSmile: 0.2 * up },
      };
    },
  },
  hello: {
    length: 2.2, slots: ["armL", "face", "body"],
    sample: ({ t, dur }) => {
      const up = hold(t, 0, 0.3, dur - 0.35, dur);
      return {
        set: { armL_raise: 1.7, armL_fwd: 0.3, armL_elbow: 1.4, armL_hand: Math.sin(t * TAU * 2.3) * 0.65 * up, lidL_R: 0.4, lidL_L: 0.4, lidU_R: 0.8, lidU_L: 0.8, pupilX: 0.15 },
        add: { bodyY: 0.05 * bump(t, 0.05, 0.55), squash: 0.05 * bump(t, 0.05, 0.4) - 0.04 * bump(t, 0.45, 0.7), mouthSmile: 0.35 * up, mouthOpen: 0.25 * up, browL_y: 0.3 * up, browR_y: 0.3 * up },
      };
    },
  },
  point: {
    length: 1.9, slots: ["armL", "armR", "head"],
    sample: ({ t, dur, dir }) => {
      const k = hold(t, 0, 0.35, dur - 0.4, dur);
      const right = dir.x >= 0;
      const lift = 1.5 + dir.y * 0.8;
      const tap = 0.08 * Math.sin(Math.max(0, t - 0.35) * TAU * 1.6) * k;
      const arm: PartialPose = right
        ? { armL_raise: lift + tap, armL_fwd: 0.55, armL_elbow: 0.1, armL_hand: 0.2 }
        : { armR_raise: lift + tap, armR_fwd: 0.55, armR_elbow: 0.1, armR_hand: 0.2 };
      return { set: arm, add: { headYaw: dir.x * 0.3 * k, headPitch: -dir.y * 0.15 * k, browL_y: 0.3 * k, pupilX: dir.x * 0.4 * k } };
    },
  },
  surprise: {
    length: 1.5, slots: ["armL", "armR", "face", "body", "mouth"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.12, dur - 0.45, dur);
      return {
        set: {
          armR_raise: 2.5, armR_elbow: 0.6, armR_fwd: 0.6, armL_raise: 2.5, armL_elbow: 0.6, armL_fwd: 0.6,
          lidU_R: 1, lidU_L: 1, lidL_R: 0, lidL_L: 0, eyeScale: 1.17, pupilSize: 0.75, browR_y: 1, browL_y: 1,
          mouthOpen: 0.85 * k, mouthSmile: 0, mouthWide: 0.75, mouthSkew: 0,
        },
        add: { squash: 0.1 * bump(t, 0, 0.35) - 0.04 * bump(t, 0.35, 0.7), bodyY: 0.06 * bump(t, 0, 0.6), bodyPitch: -0.1 * k },
      };
    },
  },
  shrug: {
    length: 1.6, slots: ["armL", "armR", "head", "face", "mouth"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.3, dur - 0.4, dur);
      return {
        set: { armR_raise: 1.0, armR_fwd: 1.0, armR_elbow: 1.3, armR_hand: 0.4, armL_raise: 1.0, armL_fwd: 1.0, armL_elbow: 1.3, armL_hand: 0.4, browL_y: 0.9, browR_y: -0.3, browR_tilt: -0.3, mouthSkew: -0.85, mouthSmile: -0.2, mouthWide: 0.85 },
        add: { headRoll: -0.2 * k, bodyY: 0.025 * k, squash: 0.03 * bump(t, 0.1, 0.6) },
      };
    },
  },
  jump: {
    length: 1.1, slots: ["body", "armL", "armR"],
    sample: ({ t }) => {
      const air = bump(t, 0.16, 0.72);
      return {
        set: { armR_raise: 1.2 + 1.2 * air, armR_elbow: 0.4, armL_raise: 1.4 + 1.1 * air, armL_elbow: 0.6 },
        add: {
          bodyY: 0.26 * air,
          squash: -0.12 * bump(t, 0, 0.18) + 0.09 * bump(t, 0.14, 0.5) - 0.1 * bump(t, 0.68, 0.95),
          hemAmp: 1.5 * air, mouthOpen: 0.35 * air, lidU_R: 0.2 * air, lidU_L: 0.2 * air,
        },
      };
    },
  },
  giggle: {
    length: 1.15, slots: ["body", "face", "mouth"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.12, dur - 0.3, dur);
      const hop = Math.abs(Math.sin(t * TAU * 2.6)) * k;
      return {
        set: { lidL_R: 0.55, lidL_L: 0.55, lidU_R: 0.75, lidU_L: 0.75, mouthSmile: 1, mouthWide: 1.3, mouthSkew: 0.1 },
        add: { bodyY: 0.03 * hop, squash: 0.03 * hop, headRoll: 0.08 * Math.sin(t * TAU * 1.3) * k, mouthOpen: 0.3 * hop },
      };
    },
  },
  talk: {
    length: 1.3, slots: ["armR"],
    sample: ({ t, dur, seed }) => {
      const k = hold(t, 0, 0.3, dur - 0.35, dur);
      return { add: { armR_raise: (0.5 + seed * 0.4) * k, armR_fwd: 0.6 * k, armR_elbow: (0.7 + seed * 0.4) * k, armR_hand: 0.3 * Math.sin(t * TAU * 1.4) * k } };
    },
  },
  yawn: {
    length: 3.0, slots: ["mouth", "face", "head", "armL", "armR"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.9, 1.9, dur);
      return {
        set: { mouthOpen: 1 * k, mouthWide: 0.85, mouthSmile: 0, mouthSkew: 0, lidU_R: 0.6 - 0.55 * k, lidU_L: 0.6 - 0.55 * k, lidL_R: 0.35, lidL_L: 0.35, browR_y: 0.4 * k, browL_y: 0.4 * k, browR_tilt: 0.3 * k, browL_tilt: 0.3 * k },
        add: { headPitch: -0.2 * k, armR_raise: 1.3 * k, armL_raise: 0.9 * k, armR_elbow: 0.6 * k, squash: 0.05 * k },
      };
    },
  },
  nod: {
    length: 0.9, slots: ["head"],
    sample: ({ t, dur }) => ({ add: { headPitch: 0.14 * Math.sin(t * TAU * 2.2) * hold(t, 0, 0.1, dur - 0.2, dur) } }),
  },
  shake: {
    length: 1.0, slots: ["head"],
    sample: ({ t, dur }) => ({ add: { headYaw: 0.22 * Math.sin(t * TAU * 2.6) * hold(t, 0, 0.1, dur - 0.2, dur) } }),
  },
  think: {
    length: 2.6, slots: ["face", "head", "armL"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.4, dur - 0.4, dur);
      return {
        set: { pupilX: -0.4, pupilY: 0.7, armL_raise: 0.45, armL_fwd: 2.0, armL_elbow: 2.2, armL_hand: 0.15 * Math.sin(t * TAU * 1.5) },
        add: { headPitch: -0.12 * k, headRoll: -0.08 * k, browR_y: 0.4 * k, mouthSkew: -0.5 * k },
      };
    },
  },
  lookAround: {
    length: 2.6, slots: ["face", "head"],
    sample: ({ t, dur, seed }) => {
      const s = seed > 0.5 ? 1 : -1;
      const x = s * (0.75 * ramp(t, 0.1, 0.5) - 1.5 * ramp(t, 1.0, 1.4) + 0.75 * ramp(t, 2.0, 2.4));
      const k = hold(t, 0, 0.2, dur - 0.3, dur);
      return { set: { pupilX: x, pupilY: 0.1 }, add: { headYaw: x * 0.22 * k, browL_y: 0.15 * k } };
    },
  },
  stretch: {
    length: 2.3, slots: ["armL", "armR", "body", "face", "mouth"],
    sample: ({ t, dur }) => {
      const k = hold(t, 0, 0.7, 1.5, dur);
      return {
        set: { armR_raise: 1.3 + 1.4 * k, armL_raise: 1.5 + 1.2 * k, armR_fwd: 0.3, armL_fwd: 0.3, armR_elbow: 0.2 * (1 - k), armL_elbow: 1.3 * (1 - k), lidU_R: 0.6 - 0.5 * k, lidU_L: 0.62 - 0.5 * k, mouthOpen: 0.35 * k, mouthSmile: 0.3 },
        add: { squash: 0.09 * k, bodyY: 0.03 * k, headPitch: -0.1 * k },
      };
    },
  },
};
