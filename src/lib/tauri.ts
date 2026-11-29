import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  COMMANDS,
  type AppConfig,
  type BleDeviceInfo,
  type BridgeState,
  type DiagnosticBundle,
  type EventName,
  type EventPayloadMap,
  type GattServiceDump,
  type PairDeviceResult,
  type PressType,
  type SelfTestReport,
  type ShiftEventPayload,
  type TargetWindowHealth,
  type TestShiftResult,
} from "../types/ipc";
import { FALLBACK_SUPPORTED_KEYS } from "./helpers";
import type { MockBridge } from "./mockBridge";

// ---------------------------------------------------------------------------
// Runtime Detection & Dev-Only Mock Bridge Loader
// ---------------------------------------------------------------------------

const BACKEND_UNAVAILABLE_MSG =
  "Di2 to ROUVY desktop backend is unavailable. Please launch the installed desktop app.";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in
      (window as unknown as Record<string, unknown>)
  );
}

let devMockPromise: Promise<MockBridge> | null = null;

async function requireDevMockBridge(): Promise<MockBridge> {
  if (import.meta.env.DEV) {
    if (!devMockPromise) {
      devMockPromise = import("./mockBridge").then((m) => m.getMockBridge());
    }
    return devMockPromise;
  }
  throw new Error(BACKEND_UNAVAILABLE_MSG);
}

// ---------------------------------------------------------------------------
// Typed Command Wrappers
// ---------------------------------------------------------------------------

export async function getBridgeState(): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).getBridgeState();
  }
  return invoke<BridgeState>(COMMANDS.GET_BRIDGE_STATE);
}

export async function startBridge(): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).startBridge();
  }
  return invoke<BridgeState>(COMMANDS.START_BRIDGE);
}

export async function stopBridge(): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).stopBridge();
  }
  return invoke<BridgeState>(COMMANDS.STOP_BRIDGE);
}

export async function setPaused(paused: boolean): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).setPaused(paused);
  }
  return invoke<BridgeState>(COMMANDS.SET_PAUSED, { paused });
}

export async function setEchoOnlyMode(enabled: boolean): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).setEchoOnlyMode(enabled);
  }
  return invoke<BridgeState>(COMMANDS.SET_ECHO_ONLY_MODE, { enabled });
}

export async function toggleSwap(): Promise<AppConfig> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).toggleSwap();
  }
  return invoke<AppConfig>(COMMANDS.TOGGLE_SWAP);
}

export async function quitApp(): Promise<void> {
  if (!isTauriRuntime()) {
    await requireDevMockBridge();
    return;
  }
  await invoke<void>(COMMANDS.QUIT_APP);
}

export async function getConfig(): Promise<AppConfig> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).getConfig();
  }
  return invoke<AppConfig>(COMMANDS.GET_CONFIG);
}

export async function saveConfig(config: AppConfig): Promise<AppConfig> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).saveConfig(config);
  }
  return invoke<AppConfig>(COMMANDS.SAVE_CONFIG, { config });
}

export async function setActiveProfile(profileId: string): Promise<AppConfig> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).setActiveProfile(profileId);
  }
  return invoke<AppConfig>(COMMANDS.SET_ACTIVE_PROFILE, { profileId });
}

export async function resetConfigDefaults(): Promise<AppConfig> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).resetConfigDefaults();
  }
  return invoke<AppConfig>(COMMANDS.RESET_CONFIG_DEFAULTS);
}

export async function scanBleDevices(
  timeoutSecs?: number | null
): Promise<BleDeviceInfo[]> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).scanBleDevices();
  }
  return invoke<BleDeviceInfo[]>(COMMANDS.SCAN_BLE_DEVICES, {
    timeoutSecs: timeoutSecs ?? null,
  });
}

export async function connectBleDevice(
  address: string,
  deviceName?: string | null
): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).connectBleDevice(address, deviceName);
  }
  return invoke<BridgeState>(COMMANDS.CONNECT_BLE_DEVICE, {
    address,
    deviceName: deviceName ?? null,
  });
}

export async function disconnectBleDevice(): Promise<BridgeState> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).disconnectBleDevice();
  }
  return invoke<BridgeState>(COMMANDS.DISCONNECT_BLE_DEVICE);
}

export async function pairBleDevice(
  address: string,
  pin?: string | null
): Promise<PairDeviceResult> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).pairBleDevice(address, pin);
  }
  return invoke<PairDeviceResult>(COMMANDS.PAIR_BLE_DEVICE, {
    address,
    pin: pin ?? null,
  });
}

export async function dumpGattServices(): Promise<GattServiceDump[]> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).dumpGattServices();
  }
  return invoke<GattServiceDump[]>(COMMANDS.DUMP_GATT_SERVICES);
}

export async function getTargetWindowHealth(): Promise<TargetWindowHealth> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).getTargetWindowHealth();
  }
  return invoke<TargetWindowHealth>(COMMANDS.GET_TARGET_WINDOW_HEALTH);
}

export async function runTestShift(
  delaySecs?: number | null,
  ignoreFocusGuard?: boolean | null
): Promise<TestShiftResult> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).runTestShift(
      delaySecs,
      ignoreFocusGuard
    );
  }
  return invoke<TestShiftResult>(COMMANDS.RUN_TEST_SHIFT, {
    delaySecs: delaySecs ?? null,
    ignoreFocusGuard: ignoreFocusGuard ?? null,
  });
}

export async function simulateButtonEvent(
  channel: number,
  pressType: PressType
): Promise<ShiftEventPayload> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).simulateButtonEvent(
      channel,
      pressType
    );
  }
  return invoke<ShiftEventPayload>(COMMANDS.SIMULATE_BUTTON_EVENT, {
    channel,
    pressType,
  });
}

export async function runSelfTest(): Promise<SelfTestReport> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).runSelfTest();
  }
  return invoke<SelfTestReport>(COMMANDS.RUN_SELF_TEST);
}

export async function exportDiagnosticBundle(): Promise<DiagnosticBundle> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).exportDiagnosticBundle();
  }
  return invoke<DiagnosticBundle>(COMMANDS.EXPORT_DIAGNOSTIC_BUNDLE);
}

export async function openBluetoothSettings(): Promise<void> {
  if (!isTauriRuntime()) {
    await requireDevMockBridge();
    return;
  }
  await invoke<void>(COMMANDS.OPEN_BLUETOOTH_SETTINGS);
}

export async function relaunchAsAdmin(): Promise<void> {
  if (!isTauriRuntime()) {
    await requireDevMockBridge();
    return;
  }
  await invoke<void>(COMMANDS.RELAUNCH_AS_ADMIN);
}

export async function setHudVisible(visible: boolean): Promise<void> {
  if (!isTauriRuntime()) {
    (await requireDevMockBridge()).updateHudSettings({ visible });
    return;
  }
  await invoke<void>(COMMANDS.SET_HUD_VISIBLE, { visible });
}

export async function setHudClickThrough(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) {
    (await requireDevMockBridge()).updateHudSettings({ clickThrough: enabled });
    return;
  }
  await invoke<void>(COMMANDS.SET_HUD_CLICK_THROUGH, { enabled });
}

export async function updateHudAppearance(
  scale: number,
  opacity: number
): Promise<void> {
  if (!isTauriRuntime()) {
    (await requireDevMockBridge()).updateHudSettings({ scale, opacity });
    return;
  }
  await invoke<void>(COMMANDS.UPDATE_HUD_APPEARANCE, { scale, opacity });
}

export async function getSupportedKeys(): Promise<string[]> {
  if (!isTauriRuntime()) {
    await requireDevMockBridge();
    return [...FALLBACK_SUPPORTED_KEYS];
  }
  return invoke<string[]>(COMMANDS.GET_SUPPORTED_KEYS);
}

// ---------------------------------------------------------------------------
// Typed Event Subscription Helper
// ---------------------------------------------------------------------------

export async function listenEvent<K extends EventName>(
  event: K,
  handler: (payload: EventPayloadMap[K]) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return (await requireDevMockBridge()).on(event, handler);
  }
  return listen<EventPayloadMap[K]>(event, (ev) => {
    handler(ev.payload);
  });
}

export async function hideMainWindowToTray(): Promise<void> {
  if (!isTauriRuntime()) {
    await requireDevMockBridge();
    return;
  }
  const win = getCurrentWindow();
  await win.hide();
}
