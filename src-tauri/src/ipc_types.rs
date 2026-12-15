//! Frozen Shared IPC Contract between the Pure Rust Tauri v2 backend
//! (`src-tauri`) and the React + TypeScript frontend (`src/types/ipc.ts`).
//!
//! # Rules
//! - Every wire type uses `#[serde(rename_all = "camelCase")]`.
//! - Every Tauri command argument in Rust `snake_case` is invoked from TypeScript
//!   in `camelCase` (Tauri v2 default).
//! - ROUVY-only for v1 using hardened Win32 `SendInput` (no OpenBikeControl,
//!   no multi-app presets).
//!
//! # Frozen Tauri Commands
//! - `get_bridge_state() -> BridgeState`
//! - `start_bridge() -> BridgeState`
//! - `stop_bridge() -> BridgeState`
//! - `set_paused(paused: bool) -> BridgeState`
//! - `set_echo_only_mode(enabled: bool) -> BridgeState`
//! - `toggle_swap() -> AppConfig`
//! - `get_config() -> AppConfig`
//! - `save_config(config: AppConfig) -> AppConfig`
//! - `set_active_profile(profile_id: String) -> AppConfig`
//! - `reset_config_defaults() -> AppConfig`
//! - `scan_ble_devices(timeout_secs: Option<f64>) -> Vec<BleDeviceInfo>`
//! - `connect_ble_device(address: String, device_name: Option<String>) -> BridgeState`
//! - `disconnect_ble_device() -> BridgeState`
//! - `pair_ble_device(address: String, pin: Option<String>) -> PairDeviceResult`
//! - `dump_gatt_services() -> Vec<GattServiceDump>`
//! - `get_target_window_health() -> TargetWindowHealth`
//! - `run_test_shift(delay_secs: Option<u8>, ignore_focus_guard: Option<bool>) -> TestShiftResult`
//! - `simulate_button_event(channel: u8, press_type: PressType) -> ShiftEventPayload`
//! - `run_self_test() -> SelfTestReport`
//! - `export_diagnostic_bundle() -> DiagnosticBundle`
//! - `open_bluetooth_settings() -> ()`
//! - `relaunch_as_admin() -> ()`
//! - `quit_app() -> ()`
//! - `hide_main_window_to_tray() -> ()`
//! - `set_hud_visible(visible: bool) -> ()`
//! - `set_hud_click_through(enabled: bool) -> ()`
//! - `update_hud_appearance(scale: f64, opacity: f64) -> ()`
//! - `get_supported_keys() -> Vec<String>`
//!
//! # Frozen Tauri Event Names (backend -> frontend)
//! - `bridge-state-changed`  -> [`BridgeState`]
//! - `config-changed`        -> [`AppConfig`]
//! - `button-event`          -> [`ButtonEventPayload`]
//! - `shift-event`           -> [`ShiftEventPayload`]
//! - `raw-packet`            -> [`RawPacketPayload`]
//! - `channel-snapshot`      -> [`ChannelSnapshotPayload`]
//! - `target-health-changed` -> [`TargetWindowHealth`]
//! - `hud-settings-changed`  -> [`HudSettingsPayload`]
//! - `confirm-exit-outdoor`  -> `()`
//! - `confirm-close-behavior` -> [`ConfirmClosePayload`]

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Shimano Di2 D-Fly BLE Protocol Constants (aligned with di2_rouvy.py)
// ---------------------------------------------------------------------------

pub const DI2_SERVICE_UUID: &str = "000018ef-5348-494d-414e-4f5f424c4500";
pub const DI2_BUTTON_CHAR_UUIDS: [&str; 2] = [
    "00002ac2-5348-494d-414e-4f5f424c4500",
    "00002ac2-0000-1000-8000-00805f9b34fb",
];
pub const DI2_BUTTON_CHAR_PREFIX: &str = "00002ac2";
pub const DI2_NAME_HINTS: [&str; 6] = ["di2", "shimano", "ew-wu", "rd-r", "st-r", "d-fly"];

pub const DFLY_UNMAPPED: u8 = 0xF0;
pub const DFLY_SHORT_PRESS: u8 = 0x10;
pub const DFLY_LONG_PRESS: u8 = 0x20;
pub const DFLY_DOUBLE_PRESS: u8 = 0x40;
pub const DFLY_PRESS_MASK: u8 = 0x70;

pub const DEFAULT_TARGET_PROCESS: &str = "ROUVY.exe";
pub const DEFAULT_PAIRING_PIN: &str = "000000";
pub const DEFAULT_IDLE_DISCONNECT_MINS: u32 = 10;

fn default_idle_disconnect_mins() -> u32 {
    DEFAULT_IDLE_DISCONNECT_MINS
}

// ---------------------------------------------------------------------------
// Tauri Event Name Constants
// ---------------------------------------------------------------------------

pub mod events {
    pub const BRIDGE_STATE_CHANGED: &str = "bridge-state-changed";
    pub const CONFIG_CHANGED: &str = "config-changed";
    pub const BUTTON_EVENT: &str = "button-event";
    pub const SHIFT_EVENT: &str = "shift-event";
    pub const RAW_PACKET: &str = "raw-packet";
    pub const CHANNEL_SNAPSHOT: &str = "channel-snapshot";
    pub const TARGET_HEALTH_CHANGED: &str = "target-health-changed";
    pub const HUD_SETTINGS_CHANGED: &str = "hud-settings-changed";
    pub const CONFIRM_EXIT_OUTDOOR: &str = "confirm-exit-outdoor";
    pub const CONFIRM_CLOSE_BEHAVIOR: &str = "confirm-close-behavior";
}

// ---------------------------------------------------------------------------
// Configuration & Profiles
// ---------------------------------------------------------------------------

/// Action triggered by a single D-Fly button gesture (short, double, or long).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GestureAction {
    /// Do nothing for this gesture.
    None,
    /// Shift down (easier gear) by `steps` clicks using the profile's `shiftDownKey` (subject to `swap`).
    ShiftDown { steps: u8 },
    /// Shift up (harder gear) by `steps` clicks using the profile's `shiftUpKey` (subject to `swap`).
    ShiftUp { steps: u8 },
    /// Send a specific ROUVY shortcut or keyboard key from the supported VK map (e.g. `space`, `k`, `e`, `w`, `s`).
    Key { key: String, count: u8 },
}

/// Visual handlebar slot used by the STI cockpit diagram.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HandlebarPosition {
    LeftHood,
    RightHood,
    #[serde(alias = "leftPaddle")]
    LeftPaddleX,
    LeftPaddleY,
    #[serde(alias = "rightPaddle")]
    RightPaddleX,
    RightPaddleY,
    LeftSprint,
    RightSprint,
    Aux,
}

impl HandlebarPosition {
    /// Returns `true` when this slot represents a physical main shift paddle (rather than top hood/sprint buttons).
    pub fn is_main_paddle(self) -> bool {
        matches!(
            self,
            HandlebarPosition::LeftPaddleX
                | HandlebarPosition::LeftPaddleY
                | HandlebarPosition::RightPaddleX
                | HandlebarPosition::RightPaddleY
        )
    }
}

/// Per-channel gesture mapping for D-Fly CH1..CH4.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelMapping {
    /// D-Fly channel number (`1..=4`).
    pub channel: u8,
    /// Human-readable label shown in the Cockpit & ticker (e.g. `"Left Hood"`).
    pub label: String,
    /// Visual handlebar positions linked to this channel (supports multi-button assignment).
    #[serde(default)]
    pub positions: Vec<HandlebarPosition>,
    pub short: GestureAction,
    pub double: GestureAction,
    pub long: GestureAction,
}

/// Named ROUVY shifting profile (built-in or user-created).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftProfile {
    pub id: String,
    pub name: String,
    pub is_built_in: bool,
    /// When `true`, displays the persistent Outdoor-Ride Safety warning and optional quit reminder.
    pub is_indoor_paddle_mode: bool,
    /// Flips Shift Down / Shift Up direction across channels (mirrors `--swap`).
    pub swap: bool,
    /// Primary ROUVY Shift Down key (default `","`, mirrors `--fly1-key`).
    pub shift_down_key: String,
    /// Primary ROUVY Shift Up key (default `"."`, mirrors `--fly2-key`).
    pub shift_up_key: String,
    /// Mappings for D-Fly channels CH1..CH4.
    pub channels: Vec<ChannelMapping>,
}

impl ShiftProfile {
    /// Returns `true` if indoor paddle mode is flagged or any channel is linked to a physical main paddle.
    pub fn uses_main_paddles(&self) -> bool {
        self.is_indoor_paddle_mode
            || self
                .channels
                .iter()
                .any(|ch| ch.positions.iter().any(|p| p.is_main_paddle()))
    }
}

/// User-selected UI theme preference.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThemePreference {
    #[default]
    System,
    Light,
    Dark,
}

/// What happens when the user clicks the main window's close (`×`) button.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CloseBehavior {
    #[default]
    Ask,
    MinimizeToTray,
    Quit,
}

/// Root persisted application configuration (`config.json`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub config_version: u32,
    pub onboarding_completed: bool,
    pub active_profile_id: String,
    pub profiles: Vec<ShiftProfile>,

    // BLE discovery & connection
    pub pinned_address: Option<String>,
    pub pinned_device_name: Option<String>,
    pub name_filter: Option<String>,
    pub scan_timeout_secs: f64,
    pub repeat_on_same_state: bool,
    pub auto_connect: bool,
    #[serde(default = "default_idle_disconnect_mins")]
    pub idle_disconnect_mins: u32,

    // Hardened Win32 SendInput timing & focus guard
    pub hold_ms: u64,
    pub gap_ms: u64,
    pub use_scancode_mode: bool,
    /// Default `true`: only inject keys when `target_process_name` (`ROUVY.exe`) is focused.
    pub rouvy_focus_guard: bool,
    pub target_process_name: String,

    // Ride-time ergonomics, Mini-HUD & desktop behavior
    #[serde(default)]
    pub theme: ThemePreference,
    pub hud_enabled: bool,
    pub hud_scale: f64,
    pub hud_opacity: f64,
    pub hud_click_through: bool,
    pub hud_position: Option<[i32; 2]>,
    pub launch_at_startup: bool,
    pub start_minimized_to_tray: bool,
    #[serde(default)]
    pub close_behavior: CloseBehavior,
    pub outdoor_restore_reminder: bool,
    pub show_sprint_shifters: bool,
    pub debug_packet_stream: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            config_version: 1,
            onboarding_completed: false,
            active_profile_id: "hood-buttons".to_string(),
            profiles: vec![
                default_hood_buttons_profile(),
                default_main_paddles_indoor_profile(),
            ],
            pinned_address: None,
            pinned_device_name: None,
            name_filter: None,
            scan_timeout_secs: 8.0,
            repeat_on_same_state: false,
            auto_connect: true,
            idle_disconnect_mins: DEFAULT_IDLE_DISCONNECT_MINS,
            hold_ms: 35,
            gap_ms: 35,
            use_scancode_mode: false,
            rouvy_focus_guard: true,
            target_process_name: DEFAULT_TARGET_PROCESS.to_string(),
            theme: ThemePreference::System,
            hud_enabled: false,
            hud_scale: 1.0,
            hud_opacity: 0.92,
            hud_click_through: false,
            hud_position: None,
            launch_at_startup: false,
            start_minimized_to_tray: false,
            close_behavior: CloseBehavior::Ask,
            outdoor_restore_reminder: true,
            show_sprint_shifters: false,
            debug_packet_stream: false,
        }
    }
}

/// Built-in default profile: Top Hood Buttons (keeps outdoor physical shifting intact).
pub fn default_hood_buttons_profile() -> ShiftProfile {
    ShiftProfile {
        id: "hood-buttons".to_string(),
        name: "ROUVY: Hood Buttons".to_string(),
        is_built_in: true,
        is_indoor_paddle_mode: false,
        swap: false,
        shift_down_key: ",".to_string(),
        shift_up_key: ".".to_string(),
        channels: vec![
            ChannelMapping {
                channel: 1,
                label: "Left Top Hood".to_string(),
                positions: vec![HandlebarPosition::LeftHood],
                short: GestureAction::ShiftDown { steps: 1 },
                double: GestureAction::ShiftDown { steps: 2 },
                long: GestureAction::ShiftDown { steps: 3 },
            },
            ChannelMapping {
                channel: 2,
                label: "Right Top Hood".to_string(),
                positions: vec![HandlebarPosition::RightHood],
                short: GestureAction::ShiftUp { steps: 1 },
                double: GestureAction::ShiftUp { steps: 2 },
                long: GestureAction::ShiftUp { steps: 3 },
            },
            ChannelMapping {
                channel: 3,
                label: "Left Aux / Sprint".to_string(),
                positions: vec![HandlebarPosition::LeftSprint],
                short: GestureAction::ShiftDown { steps: 3 },
                double: GestureAction::ShiftDown { steps: 3 },
                long: GestureAction::Key {
                    key: "space".to_string(),
                    count: 1,
                },
            },
            ChannelMapping {
                channel: 4,
                label: "Right Aux / Sprint".to_string(),
                positions: vec![HandlebarPosition::RightSprint],
                short: GestureAction::ShiftUp { steps: 3 },
                double: GestureAction::ShiftUp { steps: 3 },
                long: GestureAction::Key {
                    key: "k".to_string(),
                    count: 1,
                },
            },
        ],
    }
}

/// Built-in indoor-only profile: Main Shift Paddles (e.g. 105 Di2 ST-R7170 or trainer-dedicated).
pub fn default_main_paddles_indoor_profile() -> ShiftProfile {
    ShiftProfile {
        id: "main-paddles-indoor".to_string(),
        name: "ROUVY: Main Paddles (Indoor)".to_string(),
        is_built_in: true,
        is_indoor_paddle_mode: true,
        swap: false,
        shift_down_key: ",".to_string(),
        shift_up_key: ".".to_string(),
        channels: vec![
            ChannelMapping {
                channel: 1,
                label: "Left Outer Paddle (X)".to_string(),
                positions: vec![HandlebarPosition::LeftPaddleX],
                short: GestureAction::ShiftDown { steps: 1 },
                double: GestureAction::ShiftDown { steps: 2 },
                long: GestureAction::ShiftDown { steps: 3 },
            },
            ChannelMapping {
                channel: 2,
                label: "Right Outer Paddle (X)".to_string(),
                positions: vec![HandlebarPosition::RightPaddleX],
                short: GestureAction::ShiftUp { steps: 1 },
                double: GestureAction::ShiftUp { steps: 2 },
                long: GestureAction::ShiftUp { steps: 3 },
            },
            ChannelMapping {
                channel: 3,
                label: "Left Top Hood".to_string(),
                positions: vec![HandlebarPosition::LeftHood],
                short: GestureAction::ShiftDown { steps: 3 },
                double: GestureAction::ShiftDown { steps: 3 },
                long: GestureAction::Key {
                    key: "space".to_string(),
                    count: 1,
                },
            },
            ChannelMapping {
                channel: 4,
                label: "Right Top Hood".to_string(),
                positions: vec![HandlebarPosition::RightHood],
                short: GestureAction::ShiftUp { steps: 3 },
                double: GestureAction::ShiftUp { steps: 3 },
                long: GestureAction::Key {
                    key: "k".to_string(),
                    count: 1,
                },
            },
        ],
    }
}

// ---------------------------------------------------------------------------
// Runtime Bridge State, BLE & Target Window Health
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BridgeStatus {
    Idle,
    Scanning,
    Connecting,
    Connected,
    Paused,
    Reconnecting,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PairingState {
    Unknown,
    NotPaired,
    Paired,
    StaleBond,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    pub address: Option<String>,
    pub device_name: Option<String>,
    pub characteristic_uuid: Option<String>,
    pub pairing_state: PairingState,
    /// Optional best-effort SIG Battery (`0x180F`/`0x2A19`); omitted (`None`) if absent.
    pub battery_percent: Option<u8>,
    /// Optional best-effort SIG Device Information (`0x180A`).
    pub firmware_revision: Option<String>,
    pub model_number: Option<String>,
    /// Static scan-time RSSI only (never live connected RSSI).
    pub last_scan_rssi: Option<i16>,
    pub connected_at_ms: Option<u64>,
    pub last_error: Option<String>,
}

impl Default for ConnectionInfo {
    fn default() -> Self {
        Self {
            address: None,
            device_name: None,
            characteristic_uuid: None,
            pairing_state: PairingState::Unknown,
            battery_percent: None,
            firmware_revision: None,
            model_number: None,
            last_scan_rssi: None,
            connected_at_ms: None,
            last_error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetWindowHealth {
    pub rouvy_running: bool,
    pub rouvy_focused: bool,
    pub foreground_process_name: Option<String>,
    pub foreground_window_title: Option<String>,
    pub bridge_elevated: bool,
    pub rouvy_elevated: Option<bool>,
    pub uipi_mismatch: bool,
    pub focus_guard_active: bool,
    pub can_inject: bool,
    pub status_message: String,
}

impl Default for TargetWindowHealth {
    fn default() -> Self {
        Self {
            rouvy_running: false,
            rouvy_focused: false,
            foreground_process_name: None,
            foreground_window_title: None,
            bridge_elevated: false,
            rouvy_elevated: None,
            uipi_mismatch: false,
            focus_guard_active: true,
            can_inject: false,
            status_message: "Checking ROUVY window status...".to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChannelLiveStatus {
    Unknown,
    Unmapped,
    Idle,
    Short,
    Long,
    Double,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelSnapshotEntry {
    pub channel: u8,
    pub status: ChannelLiveStatus,
    pub raw_value: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelSnapshotPayload {
    pub counter: u8,
    pub channels: Vec<ChannelSnapshotEntry>,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeState {
    pub status: BridgeStatus,
    pub paused: bool,
    /// When `true` (e.g. Onboarding Listen & Bind / Safe Local Echo Pad),
    /// D-Fly events are emitted to the UI without calling Win32 `SendInput`.
    pub echo_only_mode: bool,
    pub connection: ConnectionInfo,
    pub target_health: TargetWindowHealth,
    pub channel_snapshot: Option<ChannelSnapshotPayload>,
    pub active_profile_id: String,
    pub swap: bool,
    pub last_shift: Option<ShiftEventPayload>,
    pub shifts_this_session: u32,
}

impl Default for BridgeState {
    fn default() -> Self {
        Self {
            status: BridgeStatus::Idle,
            paused: false,
            echo_only_mode: false,
            connection: ConnectionInfo::default(),
            target_health: TargetWindowHealth::default(),
            channel_snapshot: None,
            active_profile_id: "hood-buttons".to_string(),
            swap: false,
            last_shift: None,
            shifts_this_session: 0,
        }
    }
}

// ---------------------------------------------------------------------------
// BLE Discovery, Pairing & GATT Diagnostics
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BleDeviceInfo {
    /// Formatted MAC address (`AA:BB:CC:DD:EE:FF`).
    pub address: String,
    /// Raw 48-bit Bluetooth address for WinRT APIs.
    pub address_numeric: u64,
    pub name: Option<String>,
    pub rssi: Option<i16>,
    pub is_di2_match: bool,
    pub service_uuids: Vec<String>,
    pub is_paired: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GattCharacteristicDump {
    pub uuid: String,
    pub handle: u16,
    pub properties: Vec<String>,
    pub value_hex: Option<String>,
    pub value_ascii: Option<String>,
    pub read_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GattServiceDump {
    pub uuid: String,
    pub description: Option<String>,
    pub characteristics: Vec<GattCharacteristicDump>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairDeviceResult {
    pub success: bool,
    pub pairing_state: PairingState,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Live Event Payloads (D-Fly Buttons, Dispatched Shifts, Raw Packets, HUD)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PressType {
    Short,
    Double,
    Long,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ButtonEventPayload {
    pub channel: u8,
    pub press_type: PressType,
    pub raw_value: u8,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShiftDirection {
    Down,
    Up,
    Key,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftEventPayload {
    pub channel: u8,
    pub press_type: PressType,
    pub direction: ShiftDirection,
    pub steps: u8,
    pub key_name: String,
    pub label: String,
    pub dispatched: bool,
    pub suppressed_reason: Option<String>,
    pub target_window: Option<String>,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPacketPayload {
    /// `"rx"` for incoming BLE indication packets, `"tx"` for Win32 `SendInput` logs.
    pub direction: String,
    pub hex: String,
    pub formatted: String,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HudSettingsPayload {
    pub visible: bool,
    pub scale: f64,
    pub opacity: f64,
    pub click_through: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmClosePayload {
    pub should_prompt_outdoor_exit: bool,
}

// ---------------------------------------------------------------------------
// Self-Test, Shift Test & Diagnostic Bundle
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestShiftResult {
    pub success: bool,
    pub target_window_title: Option<String>,
    pub target_process_name: Option<String>,
    pub uipi_blocked: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTestCheck {
    pub name: String,
    pub passed: bool,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTestReport {
    pub all_passed: bool,
    pub checks: Vec<SelfTestCheck>,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticBundle {
    pub app_version: String,
    pub os_version: String,
    pub generated_at_ms: u64,
    pub bridge_state: BridgeState,
    pub config: AppConfig,
    pub self_test: SelfTestReport,
    pub gatt_services: Vec<GattServiceDump>,
    pub recent_packets: Vec<RawPacketPayload>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_confirm_close_payload_camel_case_serialization() {
        let payload = ConfirmClosePayload {
            should_prompt_outdoor_exit: true,
        };
        let json = serde_json::to_string(&payload).expect("serialize ConfirmClosePayload");
        assert_eq!(json, r#"{"shouldPromptOutdoorExit":true}"#);

        let parsed: ConfirmClosePayload =
            serde_json::from_str(&json).expect("deserialize ConfirmClosePayload");
        assert_eq!(parsed, payload);
    }
}
