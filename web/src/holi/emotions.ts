// Holi 2D — emotions. Each emotion is a full-body pose (eyes, mouth, brows, arms, body)
// plus behaviour: an entry animation, ambient animations and blink rate.
// Add new ones with defineEmotion(name, def).
import type { EmotionDef } from "./types";

export const EMOTION_DEFS: Record<string, EmotionDef> = {
  neutral: {
    pose: {},
    ambient: ["lookAround", "nod", "wave", "stretch"],
    every: [7, 14],
    blink: 4,
  },
  happy: {
    pose: {
      smile: 0.95, open: 0.28, tongue: 0.5, lowL: 0.55, lowR: 0.55, lidL: 0.05, lidR: 0.05,
      browLY: -3, browRY: -3, armL: 58, armR: 58, float: 1.25, tempo: 1.2, blush: 0.35, hem: 1.2,
    },
    enter: "giggle",
    ambient: ["giggle", "wave", "jump"],
    every: [5, 10],
    blink: 3.5,
  },
  excited: {
    pose: {
      smile: 1, open: 0.75, tongue: 0.8, mouthW: 1.1, lidL: 0, lidR: 0, lowL: 0.12, lowR: 0.12,
      eyeScale: 1.1, pupil: 1.18, browLY: -7, browRY: -7, armL: 145, armR: 145,
      float: 1.6, tempo: 1.7, sparkle: 1, hem: 1.5, hemSpeed: 1.6, sy: 1.03, sx: 0.98,
    },
    enter: "jump",
    ambient: ["jump", "wave", "giggle"],
    every: [2.5, 5],
    blink: 5,
  },
  curious: {
    pose: {
      lookX: 0.55, lookY: -0.25, faceX: 6, tilt: 9, rot: 2.5, pupil: 1.12, eyeScale: 1.04,
      browLY: 0, browRY: -7, browTilt: -0.15, lidL: 0.08, lidR: 0.02,
      smile: 0.15, open: 0.14, mouthW: 0.62, skew: -0.2, armL: 22, armR: 72,
    },
    ambient: ["lookAround", "nod"],
    every: [4, 8],
    blink: 3.5,
  },
  thinking: {
    pose: {
      lookX: 0.45, lookY: -0.8, faceX: 4, tilt: -6, lidL: 0.22, lidR: 0.18,
      browLY: 1, browRY: -7, browTilt: 0.12,
      smile: -0.12, skew: 0.65, mouthW: 0.55, armR: 150, armL: 18, float: 0.7, tempo: 0.8,
    },
    ambient: ["nod", "think"],
    every: [4, 7],
    blink: 5,
  },
  sleepy: {
    pose: {
      lidL: 0.62, lidR: 0.66, lowL: 0.12, lowR: 0.12, lookY: 0.25, pupil: 0.95,
      browLY: 3, browRY: 3, browTilt: 0.18, smile: 0.05, mouthW: 0.7,
      armL: 8, armR: 8, rot: -4, tilt: -5, y: 3, sy: 0.97, sx: 1.02,
      float: 0.45, tempo: 0.5, hem: 0.5, hemSpeed: 0.6, zzz: 1,
    },
    enter: "yawn",
    ambient: ["yawn", "stretch"],
    every: [6, 11],
    blink: 2.5,
  },
  surprised: {
    pose: {
      eyeScale: 1.16, pupil: 0.78, lidL: 0, lidR: 0, lowL: 0, lowR: 0,
      browLY: -7, browRY: -7, smile: 0, open: 0.85, mouthW: 0.62,
      armL: 118, armR: 118, sy: 1.05, sx: 0.97, y: -4, float: 1.2,
    },
    enter: "surprise",
    ambient: ["lookAround"],
    every: [5, 9],
    blink: 6,
  },
  sad: {
    pose: {
      lidL: 0.36, lidR: 0.36, lidTilt: 0.55, lookY: 0.45, lookX: -0.15, pupil: 1.08,
      browLY: -2, browRY: -2, browTilt: 0.42, smile: -0.7, mouthW: 0.8,
      armL: 6, armR: 6, y: 6, sy: 0.96, sx: 1.02, tilt: -4,
      float: 0.45, tempo: 0.6, hem: 0.45, hemSpeed: 0.6,
    },
    ambient: ["shake"],
    every: [8, 14],
    blink: 3,
  },
  embarrassed: {
    pose: {
      blush: 1, lidL: 0.3, lidR: 0.3, lowL: 0.22, lowR: 0.22, lookX: -0.6, lookY: 0.45, faceX: -6, tilt: -7, rot: -3,
      browLY: -2, browRY: -2, browTilt: 0.3, smile: 0.35, skew: -0.35, mouthW: 0.6,
      armL: 62, armR: 62, sx: 0.97, sweat: 0.9,
    },
    enter: "shake",
    ambient: ["giggle", "shake"],
    every: [5, 9],
    blink: 2.5,
  },
};

export function defineEmotion(name: string, def: EmotionDef) { EMOTION_DEFS[name] = def; }
