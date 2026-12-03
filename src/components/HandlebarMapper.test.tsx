import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, ChannelSnapshotPayload, ShiftProfile } from "../types/ipc";
import HandlebarMapper, { type SequencedButtonEvent } from "./HandlebarMapper";

function makeProfile(overrides?: Partial<ShiftProfile>): ShiftProfile {
  return {
    id: "hood-buttons",
    name: "ROUVY: Hood Buttons",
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

function makeConfig(profile: ShiftProfile = makeProfile()): AppConfig {
  return {
    configVersion: 1,
    onboardingCompleted: true,
    activeProfileId: profile.id,
    profiles: [profile],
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
    targetProcessName: "ROUVY.exe",
    theme: "dark",
    hudEnabled: false,
    hudScale: 1,
    hudOpacity: 0.92,
    hudClickThrough: false,
    hudPosition: null,
    launchAtStartup: false,
    startMinimizedToTray: false,
    minimizeToTrayOnClose: true,
    outdoorRestoreReminder: true,
    showSprintShifters: false,
    debugPacketStream: false,
  };
}

const SNAPSHOT: ChannelSnapshotPayload = {
  counter: 1,
  channels: [
    { channel: 1, status: "idle", rawValue: 0x00 },
    { channel: 2, status: "idle", rawValue: 0x00 },
    { channel: 3, status: "idle", rawValue: 0x00 },
    { channel: 4, status: "idle", rawValue: 0x00 },
  ],
  timestampMs: 1000,
};

describe("HandlebarMapper", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("supports multi-assigning one Di2 channel across multiple buttons and unassigning one keeps siblings", () => {
    let config = makeConfig();
    const onSaveConfig = vi.fn((next: AppConfig) => {
      config = next;
    });

    const { rerender } = render(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={null}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={vi.fn()}
      />
    );

    // Select Right Inner Paddle (Y) via its callout pill under Right Lever
    const rightCol = screen.getByText("Right Lever").closest("div")!;
    fireEvent.click(within(rightCol).getByRole("button", { name: /Inner Paddle \(Y\)/i }));

    // Link it to Di2 Channel 1 (already linked to Left Top Hood)
    fireEvent.change(screen.getByLabelText("Assigned Di2 channel"), {
      target: { value: "1" },
    });

    expect(onSaveConfig).toHaveBeenCalledTimes(1);
    rerender(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={null}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={vi.fn()}
      />
    );

    // Shared notice appears and both buttons show Ch 1
    expect(screen.getByText(/Also linked to/i)).toHaveTextContent(
      "Left Top Hood (A)"
    );
    const ch1Badges = screen.getAllByText("Ch 1");
    expect(ch1Badges).toHaveLength(2);

    // Unassign Left Top Hood (A); Right Inner Paddle (Y) remains linked to Ch 1
    const leftCol = screen.getByText("Left Lever").closest("div")!;
    fireEvent.click(within(leftCol).getByRole("button", { name: /Top Hood \(A\)/i }));
    fireEvent.change(screen.getByLabelText("Assigned Di2 channel"), {
      target: { value: "none" },
    });

    rerender(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={null}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={vi.fn()}
      />
    );

    expect(screen.getAllByText("Ch 1")).toHaveLength(1);
    expect(
      within(rightCol).getByRole("button", { name: /Inner Paddle \(Y\)/i })
    ).toHaveTextContent("Ch 1");
  });

  it("clears the 500ms live-press ring cleanly even after Listen & Bind saves config and another slot is selected", () => {
    vi.useFakeTimers();

    let config = makeConfig();
    const onSaveConfig = vi.fn((next: AppConfig) => {
      config = next;
    });
    const onSetEchoOnlyMode = vi.fn();

    const { rerender } = render(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={null}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={onSetEchoOnlyMode}
      />
    );

    // Select Right Inner Paddle (Y) and enter Listen & Bind
    const rightCol = screen.getByText("Right Lever").closest("div")!;
    const rightPaddlePill = within(rightCol).getByRole("button", {
      name: /Inner Paddle \(Y\)/i,
    });
    fireEvent.click(rightPaddlePill);
    fireEvent.click(screen.getByRole("button", { name: /Listen & Bind/i }));
    expect(onSetEchoOnlyMode).toHaveBeenLastCalledWith(true);

    // Physical Ch 1 press arrives while listening
    const ev: SequencedButtonEvent = {
      seq: 1,
      event: {
        channel: 1,
        pressType: "short",
        rawValue: 0x01,
        timestampMs: 1000,
      },
    };
    rerender(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={ev}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={onSetEchoOnlyMode}
      />
    );

    // Parent saves config from Listen & Bind and renders updated profile + switch selection to Right Top Hood
    rerender(
      <HandlebarMapper
        config={config}
        activeProfile={config.profiles[0]}
        channelSnapshot={SNAPSHOT}
        latestButton={ev}
        supportedKeys={[",", ".", "space", "f1"]}
        onSelectProfile={vi.fn()}
        onSaveConfig={onSaveConfig}
        onSetEchoOnlyMode={onSetEchoOnlyMode}
      />
    );

    const leftCol = screen.getByText("Left Lever").closest("div")!;
    const leftHoodPill = within(leftCol).getByRole("button", {
      name: /Top Hood \(A\)/i,
    });
    expect(leftHoodPill.className).toContain("ring-2");

    // Click another slot before 500ms elapses (previously canceled the timer and left ring stuck)
    const rightHoodPill = within(rightCol).getByRole("button", {
      name: /Top Hood \(A\)/i,
    });
    fireEvent.click(rightHoodPill);

    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(leftHoodPill.className).not.toContain("ring-2");
    expect(
      within(rightCol)
        .getByRole("button", { name: /Inner Paddle \(Y\)/i })
        .className
    ).not.toContain("ring-2");
  });
});
