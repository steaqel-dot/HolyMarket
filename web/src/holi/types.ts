// Holi 2D — shared types.
// The whole character is driven by a flat set of numeric "channels".
// Emotions, animations, gaze, speech and blinking all write into channels;
// the rig only knows how to draw one set of channel values.

export const CHANNELS = [
  // body
  "x", "y", "rot", "sx", "sy", "hem", "hemSpeed", "drift", "float", "tempo",
  // head / face turn
  "faceX", "faceY", "tilt",
  // eyes
  "lookX", "lookY", "pupil", "eyeScale", "lidL", "lidR", "lidTilt", "lowL", "lowR",
  // brows
  "browLY", "browRY", "browTilt",
  // mouth
  "smile", "open", "mouthW", "skew", "tongue",
  // arms: degrees outward from hanging (0 = down, 90 = sideways, 180 = straight up)
  "armL", "armR", "armLs", "armRs",
  // effects
  "blush", "sweat", "zzz", "sparkle",
] as const;

export type Channel = (typeof CHANNELS)[number];
export type Pose = Record<Channel, number>;
export type PartialPose = Partial<Pose>;

export const EMOTIONS = [
  "neutral", "happy", "excited", "curious", "thinking", "sleepy", "surprised", "sad", "embarrassed",
] as const;
export type BuiltinEmotion = (typeof EMOTIONS)[number];
/** Built-in emotion names, or any name added with defineEmotion(). */
export type Emotion = BuiltinEmotion | (string & {});

export const ANIMATIONS = [
  "wave", "hello", "jump", "talk", "stretch", "yawn", "surprise", "nod", "shake", "lookAround", "giggle", "shrug", "think",
] as const;
export type BuiltinAnimation = (typeof ANIMATIONS)[number];
export type AnimationName = BuiltinAnimation | (string & {});

export const STATES = ["idle", "listening", "thinking", "talking", "sleeping", "celebrating"] as const;
export type BuiltinState = (typeof STATES)[number];
export type StateName = BuiltinState | (string & {});

export interface EmotionDef {
  pose: PartialPose;
  /** Played once when the emotion is entered. */
  enter?: AnimationName;
  /** Random small animations while this emotion holds (no repeats in a row). */
  ambient?: AnimationName[];
  /** Seconds between ambient animations [min, max]. */
  every?: [number, number];
  /** Mean seconds between blinks. */
  blink?: number;
}

export interface SampleCtx {
  /** Seconds since the animation started. */
  t: number;
  /** Duration of one loop, seconds. */
  d: number;
  /** Random number fixed for this run, 0..1. */
  rnd: number;
}
export interface Sample {
  /** Channels pulled toward these values (blended by the animation's fade in/out). */
  set?: PartialPose;
  /** Channels offset by these values. */
  add?: PartialPose;
  /** Drive the mouth with talking syllables while true. */
  talk?: boolean;
}
export interface AnimationDef {
  duration: number;
  /** Higher wins. Ambient = 1, tap reactions = 5, API calls = 6 by default. */
  priority?: number;
  fadeIn?: number;
  fadeOut?: number;
  sample(c: SampleCtx): Sample;
}

export interface StateDef {
  emotion?: Emotion;
  talking?: boolean;
  idle?: boolean;
  animation?: AnimationName;
  look?: LookTarget;
}

export type LookTarget = "pointer" | "front" | "none" | { x: number; y: number } | Element;

export interface PlayOptions {
  priority?: number;
  /** Number of loops (Infinity = until stopped). */
  loops?: number;
  speed?: number;
  /** If something more important is playing, wait up to this many seconds instead of being rejected. */
  wait?: number;
}
export type PlayResult = "done" | "interrupted" | "rejected";

/** JSON-friendly command for a future AI assistant. Every field is optional. */
export interface HoliCommand {
  emotion?: Emotion;
  intensity?: number;
  /** Seconds to hold the emotion, then return to the previous one. */
  emotionFor?: number;
  animation?: AnimationName;
  loops?: number;
  state?: StateName;
  look?: "pointer" | "front" | "none" | { x: number; y: number };
  talk?: "start" | "stop" | boolean;
  /** Talk for an estimated duration based on this text. */
  say?: string;
  idle?: boolean;
  reset?: boolean;
}

export type HoliEvent =
  | "ready" | "emotion" | "state" | "animationstart" | "animationend"
  | "talkstart" | "talkend" | "tap" | "hoverstart" | "hoverend";
