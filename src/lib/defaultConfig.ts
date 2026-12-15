import {
  DEFAULT_TARGET_PROCESS,
  type AppConfig,
  type ShiftProfile,
} from "../types/ipc";

/**
 * Built-in default Di2 shift profiles shared by the mock bridge and tests.
 */
export function createDefaultProfiles(): ShiftProfile[] {
  return [
    {
      id: "hood-buttons",
      name: "Hood Buttons",
      isBuiltIn: true,
      isIndoorPaddleMode: false,
      swap: false,
      shiftDownKey: ",",
      shiftUpKey: ".",
      channels: [
        {
          channel: 1,
          label: "Left Top Hood (A)",
          positions: ["leftHood"],
          short: { kind: "shiftDown", steps: 1 },
          double: { kind: "shiftDown", steps: 2 },
          long: { kind: "shiftDown", steps: 3 },
        },
        {
          channel: 2,
          label: "Right Top Hood (A)",
          positions: ["rightHood"],
          short: { kind: "shiftUp", steps: 1 },
          double: { kind: "shiftUp", steps: 2 },
          long: { kind: "shiftUp", steps: 3 },
        },
        {
          channel: 3,
          label: "Left Sprint Button",
          positions: ["leftSprint"],
          short: { kind: "shiftDown", steps: 3 },
          double: { kind: "shiftDown", steps: 3 },
          long: { kind: "key", key: "space", count: 1 },
        },
        {
          channel: 4,
          label: "Right Sprint Button",
          positions: ["rightSprint"],
          short: { kind: "shiftUp", steps: 3 },
          double: { kind: "shiftUp", steps: 3 },
          long: { kind: "key", key: "k", count: 1 },
        },
      ],
    },
    {
      id: "main-paddles-indoor",
      name: "Main Paddles (Indoor)",
      isBuiltIn: true,
      isIndoorPaddleMode: true,
      swap: false,
      shiftDownKey: ",",
      shiftUpKey: ".",
      channels: [
        {
          channel: 1,
          label: "Left Outer Paddle (X)",
          positions: ["leftPaddleX"],
          short: { kind: "shiftDown", steps: 1 },
          double: { kind: "shiftDown", steps: 2 },
          long: { kind: "shiftDown", steps: 3 },
        },
        {
          channel: 2,
          label: "Right Outer Paddle (X)",
          positions: ["rightPaddleX"],
          short: { kind: "shiftUp", steps: 1 },
          double: { kind: "shiftUp", steps: 2 },
          long: { kind: "shiftUp", steps: 3 },
        },
        {
          channel: 3,
          label: "Left Top Hood (A)",
          positions: ["leftHood"],
          short: { kind: "shiftDown", steps: 3 },
          double: { kind: "shiftDown", steps: 3 },
          long: { kind: "key", key: "space", count: 1 },
        },
        {
          channel: 4,
          label: "Right Top Hood (A)",
          positions: ["rightHood"],
          short: { kind: "shiftUp", steps: 3 },
          double: { kind: "shiftUp", steps: 3 },
          long: { kind: "key", key: "k", count: 1 },
        },
      ],
    },
  ];
}

/**
 * Creates a full default `AppConfig` with optional field overrides.
 */
export function createDefaultConfig(overrides?: Partial<AppConfig>): AppConfig {
  return {
    configVersion: 1,
    onboardingCompleted: true,
    activeProfileId: "hood-buttons",
    profiles: createDefaultProfiles(),
    pinnedAddress: null,
    pinnedDeviceName: null,
    nameFilter: null,
    scanTimeoutSecs: 8,
    repeatOnSameState: false,
    autoConnect: true,
    idleDisconnectMins: 10,
    holdMs: 35,
    gapMs: 35,
    useScancodeMode: false,
    rouvyFocusGuard: true,
    targetProcessName: DEFAULT_TARGET_PROCESS,
    theme: "system",
    hudEnabled: false,
    hudScale: 1.0,
    hudOpacity: 0.92,
    hudClickThrough: false,
    hudPosition: null,
    launchAtStartup: false,
    startMinimizedToTray: false,
    closeBehavior: "ask",
    outdoorRestoreReminder: true,
    showSprintShifters: false,
    debugPacketStream: false,
    ...overrides,
  };
}
