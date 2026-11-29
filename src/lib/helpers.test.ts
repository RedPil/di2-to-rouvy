import { describe, expect, it } from "vitest";
import type { ShiftProfile } from "../types/ipc";
import {
  assignChannelPositionInProfile,
  cloneConfig,
  findChannelForPosition,
  formatGestureLabel,
  formatGestureShortBadge,
  getChannelPositions,
  getEffectiveDirection,
  profileUsesMainPaddles,
  resolveGestureKey,
  rssiToBars,
  unassignPositionInProfile,
} from "./helpers";

function makeProfile(overrides?: Partial<ShiftProfile>): ShiftProfile {
  return {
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
    ...overrides,
  };
}

describe("multi-position channel mapping helpers", () => {
  it("allows linking one channel to multiple physical slots without unassigning siblings", () => {
    const profile = makeProfile();

    assignChannelPositionInProfile(profile, 1, "rightPaddleY");

    const ch1 = profile.channels.find((c) => c.channel === 1)!;
    expect(getChannelPositions(ch1)).toEqual(["leftHood", "rightPaddleY"]);
    expect(ch1.label).toBe("Left Top Hood (A) + Right Inner Paddle (Y)");
    expect(findChannelForPosition(profile, "leftHood")?.channel).toBe(1);
    expect(findChannelForPosition(profile, "rightPaddleY")?.channel).toBe(1);
  });

  it("moves a physical slot cleanly from one channel to another while keeping sibling slots", () => {
    const profile = makeProfile();
    assignChannelPositionInProfile(profile, 1, "rightPaddleY");

    // Reassign leftHood to channel 2 -> removes leftHood from channel 1, keeps rightPaddleY on channel 1
    assignChannelPositionInProfile(profile, 2, "leftHood");

    expect(getChannelPositions(profile.channels[0])).toEqual(["rightPaddleY"]);
    expect(getChannelPositions(profile.channels[1])).toEqual([
      "rightHood",
      "leftHood",
    ]);
  });

  it("supports exclusive assignment when requested", () => {
    const profile = makeProfile();
    assignChannelPositionInProfile(profile, 1, "rightPaddleY");

    assignChannelPositionInProfile(profile, 1, "leftPaddleX", {
      exclusive: true,
    });

    expect(getChannelPositions(profile.channels[0])).toEqual(["leftPaddleX"]);
    expect(findChannelForPosition(profile, "leftHood")).toBeUndefined();
    expect(findChannelForPosition(profile, "rightPaddleY")).toBeUndefined();
  });

  it("unassigns only the targeted position without breaking shared siblings", () => {
    const profile = makeProfile();
    assignChannelPositionInProfile(profile, 1, "rightPaddleY");

    unassignPositionInProfile(profile, "leftHood");

    expect(findChannelForPosition(profile, "leftHood")).toBeUndefined();
    expect(findChannelForPosition(profile, "rightPaddleY")?.channel).toBe(1);
    expect(profile.channels[0].label).toBe("Right Inner Paddle (Y)");
  });
});

describe("profileUsesMainPaddles", () => {
  it("returns false for hood/sprint-only profiles", () => {
    expect(profileUsesMainPaddles(makeProfile())).toBe(false);
  });

  it("returns true when any main paddle is assigned even on a non-indoor profile", () => {
    const profile = makeProfile();
    assignChannelPositionInProfile(profile, 2, "rightPaddleX");
    expect(profile.isIndoorPaddleMode).toBe(false);
    expect(profileUsesMainPaddles(profile)).toBe(true);
  });

  it("returns true when isIndoorPaddleMode is enabled", () => {
    const profile = makeProfile({ isIndoorPaddleMode: true });
    expect(profileUsesMainPaddles(profile)).toBe(true);
  });
});

describe("gesture formatting, swap, cloneConfig, and RSSI helpers", () => {
  it("resolves directions and keys honoring swap", () => {
    const profile = makeProfile({ swap: true });
    expect(getEffectiveDirection({ kind: "shiftDown", steps: 2 }, false)).toBe(
      "down"
    );
    expect(getEffectiveDirection({ kind: "shiftDown", steps: 2 }, true)).toBe(
      "up"
    );
    expect(resolveGestureKey({ kind: "shiftDown", steps: 1 }, profile)).toBe(
      "."
    );
    expect(resolveGestureKey({ kind: "none" }, profile)).toBe("");
    expect(formatGestureLabel({ kind: "shiftDown", steps: 2 }, true)).toBe(
      "Shift Up 2x"
    );
    expect(
      formatGestureShortBadge({ kind: "key", key: "space", count: 1 }, false)
    ).toBe("Pause");
  });

  it("maps RSSI thresholds to 0..4 signal bars and deep-clones configs", () => {
    expect(rssiToBars(null)).toBe(0);
    expect(rssiToBars(-55)).toBe(4);
    expect(rssiToBars(-70)).toBe(3);
    expect(rssiToBars(-80)).toBe(2);
    expect(rssiToBars(-95)).toBe(1);

    const cfg = {
      configVersion: 1,
      onboardingCompleted: true,
      activeProfileId: "hood-buttons",
      profiles: [makeProfile()],
    } as Parameters<typeof cloneConfig>[0];
    const copy = cloneConfig(cfg);
    copy.profiles[0].name = "Mutated";
    expect(cfg.profiles[0].name).toBe("Hood Buttons");
  });
});
