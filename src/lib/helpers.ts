import type {
  AppConfig,
  ChannelLiveStatus,
  ChannelMapping,
  GestureAction,
  HandlebarPosition,
  PressType,
  ShiftDirection,
  ShiftProfile,
} from "../types/ipc";

export interface RouvyShortcutOption {
  key: string;
  label: string;
  shortLabel: string;
  description: string;
}

export const ROUVY_SHORTCUTS: RouvyShortcutOption[] = [
  {
    key: "space",
    label: "ROUVY Pause / Resume",
    shortLabel: "Pause",
    description: "Pause or resume current ride",
  },
  {
    key: "k",
    label: "ROUVY Kudos",
    shortLabel: "Kudos",
    description: "Send kudos to nearby riders",
  },
  {
    key: "e",
    label: "ROUVY ERG Mode",
    shortLabel: "ERG",
    description: "Toggle ERG mode during workouts",
  },
  {
    key: "w",
    label: "ROUVY Skip Segment",
    shortLabel: "Skip",
    description: "Skip current workout interval",
  },
  {
    key: "s",
    label: "ROUVY Screenshot",
    shortLabel: "Screenshot",
    description: "Capture ride screenshot",
  },
];

/**
 * Exact canonical keys supported by Rust `win32_input::vk_map()`.
 */
export const FALLBACK_SUPPORTED_KEYS: string[] = [
  ",",
  ".",
  "-",
  "=",
  "space",
  "enter",
  "esc",
  "left",
  "up",
  "right",
  "down",
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "i",
  "j",
  "k",
  "l",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "v",
  "w",
  "x",
  "y",
  "z",
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "f1",
  "f2",
  "f3",
  "f4",
  "f5",
  "f6",
  "f7",
  "f8",
  "f9",
  "f10",
  "f11",
  "f12",
];

export const POSITION_LABELS: Record<HandlebarPosition, string> = {
  leftHood: "Left Top Hood (A)",
  rightHood: "Right Top Hood (A)",
  leftPaddleX: "Left Outer Paddle (X)",
  leftPaddleY: "Left Inner Paddle (Y)",
  rightPaddleX: "Right Outer Paddle (X)",
  rightPaddleY: "Right Inner Paddle (Y)",
  leftSprint: "Left Sprint Button",
  rightSprint: "Right Sprint Button",
  aux: "Extra Button",
};

export const SHORT_POSITION_LABELS: Record<HandlebarPosition, string> = {
  leftHood: "Top Hood (A)",
  rightHood: "Top Hood (A)",
  leftPaddleX: "Outer Paddle (X)",
  leftPaddleY: "Inner Paddle (Y)",
  rightPaddleX: "Outer Paddle (X)",
  rightPaddleY: "Inner Paddle (Y)",
  leftSprint: "Sprint Button",
  rightSprint: "Sprint Button",
  aux: "Extra Button",
};

export function getActiveProfile(config: AppConfig): ShiftProfile | null {
  if (!config.profiles || config.profiles.length === 0) return null;
  return (
    config.profiles.find((p) => p.id === config.activeProfileId) ??
    config.profiles[0] ??
    null
  );
}

export function formatKeycap(key: string): string {
  const k = key.toLowerCase();
  if (k === "space") return "Space";
  if (k === "enter" || k === "return") return "Enter";
  if (k === "esc" || k === "escape") return "Esc";
  if (k === "up") return "Up";
  if (k === "down") return "Down";
  if (k === "left") return "Left";
  if (k === "right") return "Right";
  return key.length === 1 ? key.toUpperCase() : key.toUpperCase();
}

export function getEffectiveDirection(
  action: GestureAction,
  swap: boolean
): ShiftDirection {
  if (action.kind === "none") return "none";
  if (action.kind === "key") return "key";
  if (action.kind === "shiftDown") return swap ? "up" : "down";
  return swap ? "down" : "up";
}

export function resolveGestureKey(
  action: GestureAction,
  profile: ShiftProfile
): string {
  if (action.kind === "none") return "";
  if (action.kind === "key") return action.key;
  const dir = getEffectiveDirection(action, profile.swap);
  return dir === "down" ? profile.shiftDownKey : profile.shiftUpKey;
}

export function formatGestureLabel(
  action: GestureAction,
  swap: boolean
): string {
  if (action.kind === "none") return "Disabled";
  if (action.kind === "key") {
    const shortcut = ROUVY_SHORTCUTS.find(
      (s) => s.key.toLowerCase() === action.key.toLowerCase()
    );
    if (shortcut) {
      return `${shortcut.shortLabel} (${formatKeycap(action.key)})`;
    }
    return action.count > 1
      ? `Key ${formatKeycap(action.key)} x${action.count}`
      : `Key ${formatKeycap(action.key)}`;
  }
  const dir = getEffectiveDirection(action, swap);
  return dir === "down"
    ? `Shift Down ${action.steps}x`
    : `Shift Up ${action.steps}x`;
}

export function formatGestureShortBadge(
  action: GestureAction,
  swap: boolean
): string {
  if (action.kind === "none") return "Off";
  if (action.kind === "key") {
    const shortcut = ROUVY_SHORTCUTS.find(
      (s) => s.key.toLowerCase() === action.key.toLowerCase()
    );
    return shortcut ? shortcut.shortLabel : formatKeycap(action.key);
  }
  const dir = getEffectiveDirection(action, swap);
  return dir === "down" ? `Shift Down -${action.steps}` : `Shift Up +${action.steps}`;
}

export function formatPressType(pressType: PressType): string {
  switch (pressType) {
    case "short":
      return "Short Press";
    case "double":
      return "Double Press";
    case "long":
      return "Long Press";
  }
}

export function formatTime(ms: number, includeMillis = false): string {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  if (!includeMillis) return `${hh}:${mm}:${ss}`;
  const mmm = String(date.getMilliseconds()).padStart(3, "0");
  return `${hh}:${mm}:${ss}.${mmm}`;
}

export function rssiToBars(rssi: number | null): number {
  if (rssi == null) return 0;
  if (rssi >= -60) return 4;
  if (rssi >= -72) return 3;
  if (rssi >= -84) return 2;
  return 1;
}

export function channelStatusLabel(status: ChannelLiveStatus): string {
  switch (status) {
    case "unmapped":
      return "Not set in E-Tube";
    case "idle":
      return "Ready";
    case "short":
      return "Short Press";
    case "double":
      return "Double Press";
    case "long":
      return "Long Press";
    default:
      return "Waiting";
  }
}

export function getChannelPositions(
  mapping: ChannelMapping | undefined
): HandlebarPosition[] {
  if (!mapping) return [];
  return mapping.positions.filter((p) => p !== "aux");
}

export function isMainPaddlePosition(pos: HandlebarPosition): boolean {
  return (
    pos === "leftPaddleX" ||
    pos === "leftPaddleY" ||
    pos === "rightPaddleX" ||
    pos === "rightPaddleY"
  );
}

export function profileUsesMainPaddles(profile: ShiftProfile): boolean {
  return (
    profile.isIndoorPaddleMode ||
    profile.channels.some((ch) =>
      getChannelPositions(ch).some(isMainPaddlePosition)
    )
  );
}

export function formatChannelLabel(
  positions: HandlebarPosition[],
  channel: number
): string {
  if (positions.length === 0) return `Di2 Channel ${channel}`;
  return positions.map((p) => POSITION_LABELS[p]).join(" + ");
}

export function findChannelForPosition(
  profile: ShiftProfile,
  position: HandlebarPosition
): ChannelMapping | undefined {
  if (position === "aux") return undefined;
  return profile.channels.find((ch) =>
    getChannelPositions(ch).includes(position)
  );
}

/**
 * Links `channel` to `position` inside `profile`. Removes `position` from any
 * other channel so each physical button maps to at most one D-Fly channel, while
 * allowing the same D-Fly channel to be shared across multiple physical buttons
 * unless `options.exclusive` is true.
 */
export function assignChannelPositionInProfile(
  profile: ShiftProfile,
  channel: number,
  position: HandlebarPosition,
  options?: { exclusive?: boolean }
): void {
  const target = profile.channels.find((c) => c.channel === channel);
  if (!target) return;

  for (const ch of profile.channels) {
    if (ch.channel === channel) continue;
    const existing = getChannelPositions(ch);
    if (existing.includes(position)) {
      const nextPositions = existing.filter((p) => p !== position);
      ch.positions = nextPositions;
      ch.label = formatChannelLabel(nextPositions, ch.channel);
    }
  }

  let nextTargetPositions: HandlebarPosition[];
  if (options?.exclusive) {
    nextTargetPositions = position === "aux" ? [] : [position];
  } else {
    const existing = getChannelPositions(target);
    nextTargetPositions =
      position === "aux"
        ? existing
        : existing.includes(position)
          ? existing
          : [...existing, position];
  }
  target.positions = nextTargetPositions;
  target.label = formatChannelLabel(nextTargetPositions, target.channel);
}

export function unassignPositionInProfile(
  profile: ShiftProfile,
  position: HandlebarPosition
): void {
  if (position === "aux") return;
  for (const ch of profile.channels) {
    const existing = getChannelPositions(ch);
    if (existing.includes(position)) {
      const nextPositions = existing.filter((p) => p !== position);
      ch.positions = nextPositions;
      ch.label = formatChannelLabel(nextPositions, ch.channel);
    }
  }
}

export function cloneConfig(config: AppConfig): AppConfig {
  if (typeof structuredClone === "function") {
    return structuredClone(config);
  }
  return JSON.parse(JSON.stringify(config)) as AppConfig;
}
