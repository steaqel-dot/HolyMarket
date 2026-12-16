// Shared types of the Holi character: pose channels, emotions, actions and the
// command format a future AI assistant will send.

/** Every number the rig understands. The animator writes them, the model reads them. */
export const CHANNELS = [
  // body
  "bodyY", "bodyLean", "bodyPitch", "bodyYaw", "squash", "breath", "hemAmp", "hemSpeed",
  // head (the upper part of the bell)
  "headYaw", "headPitch", "headRoll",
  // right arm (character's right = viewer's left) and left arm
  "armR_raise", "armR_fwd", "armR_elbow", "armR_hand",
  "armL_raise", "armL_fwd", "armL_elbow", "armL_hand",
  // eyes
  "lidU_R", "lidU_L", "lidL_R", "lidL_L", "pupilX", "pupilY", "pupilSize", "eyeScale",
  // brows: raise (-1..1) and tilt (+ = inner end up, worried)
  "browR_y", "browL_y", "browR_tilt", "browL_tilt",
  // mouth
  "mouthSmile", "mouthOpen", "mouthWide", "mouthSkew",
] as const;

export type Channel = (typeof CHANNELS)[number];
export type Pose = Record<Channel, number>;
export type PartialPose = Partial<Pose>;

export const EMOTIONS = [
  "neutral", "happy", "excited", "curious", "thinking",
  "confused", "sad", "sleepy", "surprised", "shy",
] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const ACTIONS = [
  "wave", "point", "surprise", "shrug", "jump", "talk",
  "yawn", "nod", "shake", "giggle", "think", "lookAround", "stretch", "hello",
] as const;
export type ActionName = (typeof ACTIONS)[number];

/** Body parts an action occupies. Two actions on the same part do not mix: the stronger one wins. */
export type Slot = "body" | "head" | "armR" | "armL" | "face" | "mouth";

/** Where Holi looks. */
export type LookTarget =
  | "pointer"            // follows the cursor / finger
  | "camera"             // looks at the user
  | "none"               // free gaze, idle behaviour decides
  | { x: number; y: number } // a point in viewport pixels (clientX / clientY)
  | Element;             // the centre of an element on the page

export interface PlayOptions {
  /** Higher wins on shared body parts. Default: 1 for idle bits, 5 for requested actions, 8 for reactions. */
  priority?: number;
  /** Repeat count (wave, nod …). */
  loops?: number;
  /** For "point": what to point at. */
  target?: LookTarget;
  /** Speed multiplier. */
  speed?: number;
  /** If a stronger action is running, wait up to this many seconds instead of being rejected. */
  wait?: number;
}

export type ActionResult = "done" | "interrupted" | "rejected";

/**
 * One instruction from outside (UI code now, an AI assistant later). Every field is optional,
 * so a message like {"emotion":"happy","action":"wave"} is enough. Safe to build from JSON.
 */
export interface HoliCommand {
  emotion?: Emotion;
  intensity?: number;          // 0..1
  /** Seconds to hold the emotion before easing back to neutral. Omit to keep it. */
  emotionFor?: number;
  action?: ActionName;
  actionOptions?: PlayOptions;
  look?: LookTarget | "reset";
  speak?: "start" | "stop";
  /** Lip-sync level 0..1 while speaking (e.g. TTS amplitude). */
  voice?: number;
  idle?: boolean;
}

export type HoliEvent =
  | "ready" | "fallback" | "tap" | "hoverstart" | "hoverend"
  | "emotion" | "actionstart" | "actionend" | "speakstart" | "speakend";
