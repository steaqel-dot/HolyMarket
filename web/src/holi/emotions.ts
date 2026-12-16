import type { ActionName, Emotion, PartialPose } from "./types";

/**
 * An emotion is more than a face: a target pose for the whole body, how the idle
 * motion feels (tempo, energy, how much he floats), where the gaze tends to go,
 * and which small actions he does on his own while in that mood.
 */
export interface EmotionDef {
  pose: PartialPose;
  /** Idle tempo multiplier (breathing, sway, hem). */
  tempo: number;
  /** Idle motion amplitude. */
  energy: number;
  /** Float height multiplier. */
  float: number;
  /** 0 = ignores the user, 1 = follows the target fully, negative = avoids it. */
  gaze: number;
  /** Seconds between blinks (mean). */
  blinkEvery: number;
  /** Played once when the emotion starts. */
  enter?: ActionName;
  /** Ambient actions picked at random while idle in this mood. */
  ambient: ActionName[];
}

export const EMOTION_DEFS: Record<Emotion, EmotionDef> = {
  neutral: {
    pose: {},
    tempo: 1, energy: 1, float: 1, gaze: 0.85, blinkEvery: 4.2,
    ambient: ["lookAround", "nod", "stretch"],
  },
  happy: {
    pose: {
      lidU_R: 0.78, lidU_L: 0.8, lidL_R: 0.42, lidL_L: 0.42, pupilX: 0.1,
      browR_y: 0.35, browL_y: 0.45, mouthSmile: 1, mouthWide: 1.25, mouthSkew: 0.1, mouthOpen: 0.25,
      armR_raise: 1.6, armR_elbow: 0.5, armL_raise: 2.0, armL_elbow: 0.7, squash: 0.02, headRoll: 0.06,
    },
    tempo: 1.35, energy: 1.25, float: 1.3, gaze: 1, blinkEvery: 3.5,
    enter: "giggle", ambient: ["giggle", "wave", "nod"],
  },
  excited: {
    pose: {
      lidU_R: 1, lidU_L: 1, lidL_R: 0.2, lidL_L: 0.2, eyeScale: 1.1, pupilX: 0, pupilSize: 0.82,
      browR_y: 0.8, browL_y: 0.85, mouthSmile: 1, mouthOpen: 0.6, mouthWide: 1.3, mouthSkew: 0,
      armR_raise: 2.4, armR_fwd: 0.4, armR_elbow: 0.6, armL_raise: 2.4, armL_fwd: 0.4, armL_elbow: 0.6, squash: 0.05,
    },
    tempo: 1.9, energy: 1.6, float: 1.7, gaze: 1, blinkEvery: 5,
    enter: "jump", ambient: ["jump", "giggle"],
  },
  curious: {
    pose: {
      lidU_R: 0.86, lidU_L: 0.9, lidL_R: 0.1, lidL_L: 0.1, pupilSize: 1.05,
      browR_y: -0.1, browL_y: 0.75, browL_tilt: -0.2, mouthSmile: 0.2, mouthOpen: 0.12, mouthWide: 0.7, mouthSkew: 0.2,
      headRoll: 0.2, headPitch: 0.06, bodyPitch: 0.12, bodyLean: 0.08, armR_raise: 0.9, armL_raise: 1.5, armL_elbow: 1.6,
    },
    tempo: 0.95, energy: 0.9, float: 1, gaze: 1, blinkEvery: 5,
    enter: "lookAround", ambient: ["lookAround", "nod"],
  },
  thinking: {
    pose: {
      lidU_R: 0.62, lidU_L: 0.66, lidL_R: 0.2, lidL_L: 0.2, pupilX: -0.35, pupilY: 0.65,
      browR_y: 0.55, browL_y: -0.15, browR_tilt: 0.25, mouthSmile: -0.05, mouthSkew: -0.6, mouthWide: 0.8,
      headPitch: -0.12, headRoll: -0.1, headYaw: -0.12,
      armL_raise: 0.45, armL_fwd: 2.0, armL_elbow: 2.2, armR_raise: 0.9,
    },
    tempo: 0.7, energy: 0.6, float: 0.8, gaze: 0.15, blinkEvery: 3.2,
    enter: "think", ambient: ["think", "lookAround"],
  },
  confused: {
    pose: {
      lidU_R: 0.75, lidU_L: 0.92, lidL_R: 0.15, lidL_L: 0.05, pupilX: 0.1, pupilSize: 0.92,
      browR_y: -0.35, browL_y: 0.85, browR_tilt: -0.35, browL_tilt: -0.1,
      mouthSmile: -0.25, mouthSkew: -0.8, mouthWide: 0.85, headRoll: -0.18, bodyLean: -0.06,
      armR_raise: 1.0, armR_fwd: 0.9, armR_elbow: 1.1, armL_raise: 1.0, armL_fwd: 0.9, armL_elbow: 1.1,
    },
    tempo: 0.9, energy: 0.9, float: 0.9, gaze: 0.7, blinkEvery: 2.8,
    enter: "shrug", ambient: ["shrug", "shake", "lookAround"],
  },
  sad: {
    pose: {
      lidU_R: 0.5, lidU_L: 0.5, lidL_R: 0.08, lidL_L: 0.08, pupilX: -0.1, pupilY: -0.45,
      browR_y: 0.2, browL_y: 0.2, browR_tilt: 0.85, browL_tilt: 0.85,
      mouthSmile: -0.75, mouthSkew: 0, mouthWide: 0.85,
      headPitch: 0.2, bodyPitch: 0.08, squash: -0.04, bodyY: -0.04,
      armR_raise: 0.25, armR_fwd: 0.3, armR_elbow: 0, armL_raise: 0.3, armL_fwd: 0.3, armL_elbow: 0.05, hemAmp: 0.45,
    },
    tempo: 0.6, energy: 0.5, float: 0.45, gaze: 0.3, blinkEvery: 3.6,
    ambient: ["lookAround"],
  },
  sleepy: {
    pose: {
      lidU_R: 0.24, lidU_L: 0.28, lidL_R: 0.3, lidL_L: 0.3, pupilY: -0.2, pupilX: 0.1,
      browR_y: -0.25, browL_y: -0.2, mouthSmile: 0.15, mouthSkew: 0.2, mouthWide: 0.8,
      headPitch: 0.16, headRoll: 0.12, squash: -0.03,
      armR_raise: 0.4, armR_elbow: 0.1, armL_raise: 0.5, armL_elbow: 0.2, hemAmp: 0.55,
    },
    tempo: 0.45, energy: 0.7, float: 0.6, gaze: 0.2, blinkEvery: 2.5,
    enter: "yawn", ambient: ["yawn", "stretch"],
  },
  surprised: {
    pose: {
      lidU_R: 1, lidU_L: 1, lidL_R: 0, lidL_L: 0, eyeScale: 1.16, pupilX: 0, pupilY: 0.05, pupilSize: 0.78,
      browR_y: 1, browL_y: 1, mouthSmile: 0, mouthOpen: 0.85, mouthWide: 0.75, mouthSkew: 0,
      armR_raise: 2.3, armR_fwd: 0.5, armR_elbow: 0.8, armL_raise: 2.3, armL_fwd: 0.5, armL_elbow: 0.8, squash: 0.07, bodyPitch: -0.08,
    },
    tempo: 1.2, energy: 0.8, float: 1.2, gaze: 1, blinkEvery: 6,
    enter: "surprise", ambient: ["lookAround"],
  },
  shy: {
    pose: {
      lidU_R: 0.58, lidU_L: 0.6, lidL_R: 0.35, lidL_L: 0.35, pupilX: -0.55, pupilY: -0.5,
      browR_y: 0.3, browL_y: 0.35, browR_tilt: 0.45, browL_tilt: 0.45,
      mouthSmile: 0.45, mouthWide: 0.6, mouthSkew: -0.3,
      headYaw: -0.14, headPitch: 0.14, headRoll: 0.12, bodyYaw: -0.08,
      armR_raise: 0.55, armR_fwd: 1.35, armR_elbow: 0.5, armL_raise: 0.55, armL_fwd: 1.35, armL_elbow: 0.5,
    },
    tempo: 0.85, energy: 0.6, float: 0.8, gaze: -0.6, blinkEvery: 2.6,
    ambient: ["lookAround"],
  },
};
