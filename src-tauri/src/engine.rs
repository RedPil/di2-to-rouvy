//! Core async runtime engine for the Di2-to-ROUVY desktop bridge.
//!
//! Coordinates:
//! - Persistent `AppConfig` and live `BridgeState`
//! - Auto-reconnecting WinRT BLE session loop (2s -> 5s backoff, resets `DFlyStateTracker` each reconnect)
//! - Bounded mpsc shift execution queue (drops stale >500ms events and queued hardware events on disconnect)
//! - Focus Guard (`ROUVY.exe`) + Echo-Only mode (Onboarding Safe Echo Pad) + Pause state
//! - Background foreground/UIPI health monitor emitting `target-health-changed`
//! - Hardware-free `simulate_button_event` running through the exact real dispatcher & event pipeline
//! - Mini-HUD visibility, click-through, and scale/opacity control

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Wry};
use tokio::sync::{mpsc, Mutex, Notify};

use crate::ble_winrt::{self, BleSessionEvent, BleStopHandle};
use crate::config::{self, active_profile, active_profile_mut};
use crate::dispatcher;
use crate::ipc_types::{
    events, AppConfig, BleDeviceInfo, BridgeState, BridgeStatus, ButtonEventPayload,
    ConnectionInfo, DiagnosticBundle, GattServiceDump, HudSettingsPayload, PairDeviceResult,
    PairingState, PressType, RawPacketPayload, SelfTestReport, ShiftDirection, ShiftEventPayload,
    ShiftProfile, TargetWindowHealth, TestShiftResult, ThemePreference, DFLY_DOUBLE_PRESS,
    DFLY_LONG_PRESS, DFLY_SHORT_PRESS, DFLY_UNMAPPED,
};
use crate::protocol::{self, ButtonEvent, DFlyStateTracker};
use crate::tray;
use crate::win32_input::{self, PowerEvent};

const MAX_RECENT_PACKETS: usize = 200;
const MAX_SCAN_RSSI_CACHE: usize = 256;
const SHIFT_QUEUE_CAPACITY: usize = 32;
const STALE_EVENT_THRESHOLD: Duration = Duration::from_millis(500);
const BLE_TEARDOWN_TIMEOUT: Duration = Duration::from_millis(2500);
const BLE_LISTEN_JOIN_TIMEOUT: Duration = Duration::from_millis(2200);
const SLEEP_DISCONNECT_QUIET_SECS: u64 = 60;
const HUD_MOVE_DEBOUNCE: Duration = Duration::from_millis(450);
const BASE_HUD_WIDTH: f64 = 248.0;
const BASE_HUD_HEIGHT: f64 = 46.0;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct QueuedShiftEvent {
    event: ButtonEvent,
    enqueued_at: Instant,
    is_simulated: bool,
    reply_tx: Option<tokio::sync::oneshot::Sender<ShiftEventPayload>>,
}

struct BridgeRunner {
    stop_flag: Arc<AtomicBool>,
    stop_notify: Arc<Notify>,
    active_ble_stop: Arc<std::sync::Mutex<Option<BleStopHandle>>>,
    handle: JoinHandle<()>,
}

pub struct BridgeEngine {
    config: RwLock<AppConfig>,
    state: RwLock<BridgeState>,
    recent_packets: RwLock<VecDeque<RawPacketPayload>>,
    cached_gatt: RwLock<Vec<GattServiceDump>>,
    scan_rssi_cache: RwLock<HashMap<String, i16>>,
    bridge_runner: Mutex<Option<BridgeRunner>>,
    shift_tx: mpsc::Sender<QueuedShiftEvent>,
    connected_flag: Arc<AtomicBool>,
    last_activity_ms: AtomicU64,
    window_signal: Arc<win32_input::WindowWatchSignal>,
    idle_notify: Arc<Notify>,
    watched_target_pids: Arc<std::sync::Mutex<HashSet<u32>>>,
    elevated_exit_recheck_pending: Arc<AtomicBool>,
    used_indoor_paddle_mode: AtomicBool,
    pending_hud_pos: Arc<std::sync::Mutex<Option<[i32; 2]>>>,
    hud_pos_seq: Arc<AtomicU64>,
    sim_counter: AtomicU8,
}

impl BridgeEngine {
    /// Construct a new `BridgeEngine`, loading persisted `AppConfig` and preparing the bounded
    /// shift execution queue. Call `start_background_tasks` once `AppHandle` is ready.
    pub fn new() -> (Arc<Self>, mpsc::Receiver<QueuedShiftEvent>) {
        let cfg = config::load_config();
        let active_prof = active_profile(&cfg);
        let started_in_indoor_mode = active_prof.uses_main_paddles();
        let initial_health = win32_input::inspect_target_window_health(
            &cfg.target_process_name,
            cfg.rouvy_focus_guard,
        );

        let initial_state = BridgeState {
            status: BridgeStatus::Idle,
            paused: false,
            echo_only_mode: false,
            connection: ConnectionInfo {
                address: cfg.pinned_address.clone(),
                device_name: cfg.pinned_device_name.clone(),
                ..ConnectionInfo::default()
            },
            target_health: initial_health,
            channel_snapshot: None,
            active_profile_id: active_prof.id.clone(),
            swap: active_prof.swap,
            last_shift: None,
            shifts_this_session: 0,
        };

        let (shift_tx, shift_rx) = mpsc::channel(SHIFT_QUEUE_CAPACITY);

        let engine = Arc::new(Self {
            config: RwLock::new(cfg),
            state: RwLock::new(initial_state),
            recent_packets: RwLock::new(VecDeque::with_capacity(MAX_RECENT_PACKETS)),
            cached_gatt: RwLock::new(Vec::new()),
            scan_rssi_cache: RwLock::new(HashMap::new()),
            bridge_runner: Mutex::new(None),
            shift_tx,
            connected_flag: Arc::new(AtomicBool::new(false)),
            last_activity_ms: AtomicU64::new(now_ms()),
            window_signal: Arc::new(win32_input::WindowWatchSignal::new()),
            idle_notify: Arc::new(Notify::new()),
            watched_target_pids: Arc::new(std::sync::Mutex::new(HashSet::new())),
            elevated_exit_recheck_pending: Arc::new(AtomicBool::new(false)),
            used_indoor_paddle_mode: AtomicBool::new(started_in_indoor_mode),
            pending_hud_pos: Arc::new(std::sync::Mutex::new(None)),
            hud_pos_seq: Arc::new(AtomicU64::new(0)),
            sim_counter: AtomicU8::new(1),
        });

        (engine, shift_rx)
    }

    /// Spawn the sequential shift worker, background foreground/UIPI monitor,
    /// Windows sleep/resume watcher, and optional startup auto-connect.
    pub fn start_background_tasks(
        self: &Arc<Self>,
        app: AppHandle<Wry>,
        mut shift_rx: mpsc::Receiver<QueuedShiftEvent>,
    ) {
        // 1. Sequential shift dispatch worker
        let engine_shift = Arc::clone(self);
        let app_shift = app.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(item) = shift_rx.recv().await {
                let payload = engine_shift.execute_queued_event(&app_shift, item).await;
                if let Some((tx, pl)) = payload {
                    let _ = tx.send(pl);
                }
            }
        });

        // 2. Event-driven foreground window, ROUVY lifecycle & UIPI health watcher (0% idle CPU)
        let engine_health = Arc::clone(self);
        let app_health = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut first_pass = true;
            loop {
                if first_pass {
                    first_pass = false;
                } else {
                    engine_health.window_signal.notified().await;
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }

                let had_destroy = engine_health.window_signal.take_saw_destroy();
                let _ = engine_health
                    .refresh_target_health_live(&app_health, had_destroy)
                    .await;
            }
        });

        // 2b. Single one-shot idle-disconnect timer (sleeps once for the remaining timeout, 0% CPU)
        let engine_idle = Arc::clone(self);
        let app_idle = app.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let idle_mins = engine_idle.get_config().idle_disconnect_mins;
                let st = engine_idle.get_bridge_state();
                let bridge_running = engine_idle.is_bridge_running().await;
                let elapsed = engine_idle.idle_elapsed();

                match compute_next_idle_disconnect_wait(
                    idle_mins,
                    bridge_running,
                    st.target_health.rouvy_running,
                    st.echo_only_mode,
                    elapsed,
                ) {
                    None => {
                        engine_idle.idle_notify.notified().await;
                    }
                    Some(wait) if wait.is_zero() => {
                        // Safeguard: verify ROUVY isn't actually open before disconnecting (in case a Win32 hook was missed).
                        let fresh_health =
                            engine_idle.refresh_target_health_live(&app_idle, false).await;
                        if fresh_health.as_ref().is_some_and(|h| h.rouvy_running) {
                            tracing::debug!(
                                "Idle disconnect cancelled — live check confirmed ROUVY is running."
                            );
                            continue;
                        }

                        let idle_mins_now = engine_idle.get_config().idle_disconnect_mins;
                        let st_now = engine_idle.get_bridge_state();
                        let bridge_running_now = engine_idle.is_bridge_running().await;
                        let elapsed_now = engine_idle.idle_elapsed();
                        if compute_next_idle_disconnect_wait(
                            idle_mins_now,
                            bridge_running_now,
                            st_now.target_health.rouvy_running,
                            st_now.echo_only_mode,
                            elapsed_now,
                        ) != Some(Duration::ZERO)
                        {
                            continue;
                        }

                        tracing::info!(
                            "Auto-disconnecting Di2 bridge after {} min idle (ROUVY not running).",
                            idle_mins_now
                        );
                        let _ = engine_idle
                            .stop_bridge_with_reason(
                                &app_idle,
                                Some(format!(
                                    "Auto-disconnected after {idle_mins_now} min idle (ROUVY not running). Wake Di2 and click Reconnect when ready."
                                )),
                            )
                            .await;
                    }
                    Some(wait) => {
                        tokio::select! {
                            _ = tokio::time::sleep(wait) => {}
                            _ = engine_idle.idle_notify.notified() => {}
                        }
                    }
                }
            }
        });

        // 3. Windows system watcher (WM_POWERBROADCAST sleep/resume + SHELLHOOK/SetWinEventHook)
        let (power_tx, mut power_rx) = mpsc::unbounded_channel::<PowerEvent>();
        win32_input::spawn_system_watcher(power_tx, Arc::clone(&self.window_signal));
        let engine_power = Arc::clone(self);
        let app_power = app.clone();
        tauri::async_runtime::spawn(async move {
            let mut was_active_before_suspend = false;
            let mut last_resume_at: Option<Instant> = None;

            while let Some(evt) = power_rx.recv().await {
                match evt {
                    PowerEvent::Suspend => {
                        if engine_power.is_bridge_running().await {
                            tracing::info!(
                                "System suspending — stopping active BLE bridge cleanly."
                            );
                            was_active_before_suspend = true;
                            let _ = engine_power.stop_bridge(&app_power).await;
                        }
                    }
                    PowerEvent::Resume => {
                        // Windows frequently delivers both PBT_APMRESUMEAUTOMATIC and
                        // PBT_APMRESUMESUSPEND back-to-back; debounce within 3s.
                        if last_resume_at
                            .is_some_and(|ts| ts.elapsed() < Duration::from_secs(3))
                        {
                            continue;
                        }
                        last_resume_at = Some(Instant::now());

                        let still_running = engine_power.is_bridge_running().await;
                        if was_active_before_suspend || still_running {
                            was_active_before_suspend = false;
                            tracing::info!(
                                "System resumed from sleep — resetting and reconnecting BLE bridge."
                            );
                            let _ = engine_power.stop_bridge(&app_power).await;
                            // Allow Windows Bluetooth stack to re-initialize after resume
                            tokio::time::sleep(Duration::from_secs(2)).await;
                            let _ = engine_power.start_bridge(&app_power).await;
                        }
                    }
                }
            }
        });

        // 4. Auto-connect on startup if enabled and onboarding is completed (or pinned device exists)
        let cfg = self.get_config();
        if cfg.auto_connect && (cfg.onboarding_completed || cfg.pinned_address.is_some()) {
            let engine_auto = Arc::clone(self);
            let app_auto = app;
            tauri::async_runtime::spawn(async move {
                let _ = engine_auto.start_bridge(&app_auto).await;
            });
        }
    }

    // -----------------------------------------------------------------------
    // Read Helpers & Event Emission
    // -----------------------------------------------------------------------

    pub fn get_config(&self) -> AppConfig {
        self.config
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn get_bridge_state(&self) -> BridgeState {
        self.state.read().map(|g| g.clone()).unwrap_or_default()
    }

    fn emit_state(&self, app: &AppHandle<Wry>) {
        let state = self.get_bridge_state();
        let cfg = self.get_config();
        let _ = app.emit(events::BRIDGE_STATE_CHANGED, &state);
        tray::refresh_tray(app, &state, &cfg);
    }

    fn emit_config(&self, app: &AppHandle<Wry>) {
        let cfg = self.get_config();
        let state = self.get_bridge_state();
        let _ = app.emit(events::CONFIG_CHANGED, &cfg);
        tray::refresh_tray(app, &state, &cfg);
    }

    fn emit_hud_settings(&self, app: &AppHandle<Wry>, cfg: &AppConfig) {
        let payload = HudSettingsPayload {
            visible: cfg.hud_enabled,
            scale: cfg.hud_scale,
            opacity: cfg.hud_opacity,
            click_through: cfg.hud_click_through,
        };
        let _ = app.emit(events::HUD_SETTINGS_CHANGED, &payload);
    }

    fn record_and_emit_packet(&self, app: &AppHandle<Wry>, packet: RawPacketPayload) {
        if let Ok(mut buf) = self.recent_packets.write() {
            if buf.len() >= MAX_RECENT_PACKETS {
                buf.pop_front();
            }
            buf.push_back(packet.clone());
        }
        if self.get_config().debug_packet_stream {
            let _ = app.emit(events::RAW_PACKET, &packet);
        }
    }

    /// Whether a real app exit should prompt the Outdoor Restore Reminder modal first.
    pub fn should_prompt_outdoor_exit(&self) -> bool {
        let cfg = self.get_config();
        should_prompt_outdoor_exit_for(
            cfg.outdoor_restore_reminder,
            self.used_indoor_paddle_mode.load(Ordering::SeqCst),
            active_profile(&cfg),
        )
    }

    fn touch_activity(&self) {
        self.last_activity_ms.store(now_ms(), Ordering::SeqCst);
        self.idle_notify.notify_one();
    }

    fn idle_elapsed(&self) -> Duration {
        Duration::from_millis(
            now_ms().saturating_sub(self.last_activity_ms.load(Ordering::SeqCst)),
        )
    }

    /// Clear `echo_only_mode` (e.g. whenever the main cockpit window hides to tray) so
    /// shifts are never silently swallowed after closing the wizard or mapper to tray.
    pub fn clear_echo_only_mode(&self, app: &AppHandle<Wry>) {
        let was_enabled = if let Ok(mut st) = self.state.write() {
            if st.echo_only_mode {
                st.echo_only_mode = false;
                true
            } else {
                false
            }
        } else {
            false
        };
        if was_enabled {
            self.touch_activity();
            self.emit_state(app);
        }
    }

    pub async fn is_bridge_running(&self) -> bool {
        self.bridge_runner
            .lock()
            .await
            .as_ref()
            .is_some_and(|r| !r.stop_flag.load(Ordering::SeqCst))
    }

    /// Cleanly flush pending config, stop BLE, close the Mini-HUD window, and exit the process.
    pub async fn shutdown_and_quit(&self, app: &AppHandle<Wry>) {
        self.flush_pending_hud_position();
        let _ = self.stop_bridge(app).await;
        if let Some(hud) = app.get_webview_window("hud") {
            let _ = hud.close();
        }
        app.exit(0);
    }

    fn update_target_health(&self, app: &AppHandle<Wry>, health: TargetWindowHealth) {
        let changed = if let Ok(mut st) = self.state.write() {
            if st.target_health != health {
                st.target_health = health.clone();
                true
            } else {
                false
            }
        } else {
            false
        };

        if changed {
            let _ = app.emit(events::TARGET_HEALTH_CHANGED, &health);
            self.emit_state(app);
        }
    }

    async fn refresh_target_health_live(
        self: &Arc<Self>,
        app: &AppHandle<Wry>,
        had_destroy: bool,
    ) -> Option<TargetWindowHealth> {
        let prev_rouvy_running = self.get_bridge_state().target_health.rouvy_running;
        let (target_proc, focus_guard) = {
            let cfg = self.get_config();
            (cfg.target_process_name, cfg.rouvy_focus_guard)
        };
        let (health, target_pids) = tokio::task::spawn_blocking(move || {
            win32_input::inspect_target_window_health_with_pids(&target_proc, focus_guard)
        })
        .await
        .ok()?;

        let rouvy_running = health.rouvy_running;
        let uipi_mismatch = health.uipi_mismatch;
        self.update_target_health(app, health.clone());

        if rouvy_running {
            self.touch_activity();

            for pid in target_pids {
                let should_spawn = self
                    .watched_target_pids
                    .lock()
                    .map(|mut set| set.insert(pid))
                    .unwrap_or(false);
                if should_spawn {
                    let pids_ref = Arc::clone(&self.watched_target_pids);
                    let sig_ref = Arc::clone(&self.window_signal);
                    let _ = std::thread::Builder::new()
                        .name(format!("di2-pid-wait-{pid}"))
                        .spawn(move || {
                            let waited = win32_input::watch_pid_exit_blocking(pid);
                            if let Ok(mut set) = pids_ref.lock() {
                                set.remove(&pid);
                            }
                            if waited {
                                sig_ref.signal(false);
                            }
                        });
                }
            }

            // Elevated ROUVY processes deny OpenProcess(SYNCHRONIZE); if a top-level
            // window just closed while ROUVY is elevated, re-check once after 1.5s.
            if had_destroy
                && uipi_mismatch
                && !self
                    .elevated_exit_recheck_pending
                    .swap(true, Ordering::AcqRel)
            {
                let sig_recheck = Arc::clone(&self.window_signal);
                let pending_flag = Arc::clone(&self.elevated_exit_recheck_pending);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                    pending_flag.store(false, Ordering::Release);
                    sig_recheck.signal(false);
                });
            }
        } else if prev_rouvy_running {
            // Start the idle countdown from the moment ROUVY actually exited.
            self.touch_activity();
        } else {
            self.idle_notify.notify_one();
        }

        Some(health)
    }

    // -----------------------------------------------------------------------
    // Configuration & Profile Commands
    // -----------------------------------------------------------------------

    pub fn save_config(&self, app: &AppHandle<Wry>, incoming: AppConfig) -> Result<AppConfig, String> {
        let sanitized = config::sanitize_config(incoming);
        config::validate_config(&sanitized)?;
        config::save_config(&sanitized)?;

        let prev_cfg = self.get_config();
        if let Ok(mut cfg_guard) = self.config.write() {
            *cfg_guard = sanitized.clone();
        }

        // Track if user has used a profile with main paddles during this session
        let prof = active_profile(&sanitized);
        if prof.uses_main_paddles() {
            self.used_indoor_paddle_mode.store(true, Ordering::SeqCst);
        }

        // Sync active profile ID & swap into runtime BridgeState
        if let Ok(mut st) = self.state.write() {
            st.active_profile_id = prof.id.clone();
            st.swap = prof.swap;
        }

        // Sync Windows autostart if changed
        if prev_cfg.launch_at_startup != sanitized.launch_at_startup {
            sync_autostart(app, sanitized.launch_at_startup);
        }

        // Reset idle timer when the user changes the auto-disconnect timeout
        if prev_cfg.idle_disconnect_mins != sanitized.idle_disconnect_mins {
            self.touch_activity();
        }

        // Refresh target window health immediately if target process or focus guard changed
        if prev_cfg.target_process_name != sanitized.target_process_name
            || prev_cfg.rouvy_focus_guard != sanitized.rouvy_focus_guard
        {
            self.window_signal.signal(false);
        }

        // Keep native window theme and background color aligned with user preference
        if prev_cfg.theme != sanitized.theme {
            apply_main_window_theme(app, sanitized.theme);
        }

        // Only touch HUD native window properties when HUD-relevant settings actually changed
        // (never re-showing or stealing focus from ROUVY on unrelated save_config calls)
        let hud_window_changed = prev_cfg.hud_enabled != sanitized.hud_enabled
            || (prev_cfg.hud_scale - sanitized.hud_scale).abs() > f64::EPSILON
            || prev_cfg.hud_click_through != sanitized.hud_click_through
            || prev_cfg.hud_position != sanitized.hud_position;
        if hud_window_changed {
            let _ = self.apply_hud_window_settings_diff(app, Some(&prev_cfg), &sanitized);
        }

        let hud_payload_changed = hud_window_changed
            || (prev_cfg.hud_opacity - sanitized.hud_opacity).abs() > f64::EPSILON;
        if hud_payload_changed {
            self.emit_hud_settings(app, &sanitized);
        }

        self.emit_config(app);
        self.emit_state(app);

        Ok(sanitized)
    }

    pub fn set_active_profile(
        &self,
        app: &AppHandle<Wry>,
        profile_id: String,
    ) -> Result<AppConfig, String> {
        let mut cfg = self.get_config();
        if !cfg.profiles.iter().any(|p| p.id == profile_id) {
            return Err(format!("Profile '{profile_id}' was not found."));
        }
        cfg.active_profile_id = profile_id;
        self.save_config(app, cfg)
    }

    pub fn toggle_swap(&self, app: &AppHandle<Wry>) -> Result<AppConfig, String> {
        let mut cfg = self.get_config();
        {
            let prof = active_profile_mut(&mut cfg);
            prof.swap = !prof.swap;
        }
        self.save_config(app, cfg)
    }

    pub fn reset_config_defaults(&self, app: &AppHandle<Wry>) -> Result<AppConfig, String> {
        let defaults = AppConfig::default();
        self.save_config(app, defaults)
    }

    // -----------------------------------------------------------------------
    // Pause & Echo-Only Mode Commands
    // -----------------------------------------------------------------------

    pub fn set_paused(&self, app: &AppHandle<Wry>, paused: bool) -> BridgeState {
        if let Ok(mut st) = self.state.write() {
            st.paused = paused;
            if paused && st.status == BridgeStatus::Connected {
                st.status = BridgeStatus::Paused;
            } else if !paused && st.status == BridgeStatus::Paused {
                st.status = if self.connected_flag.load(Ordering::SeqCst) {
                    BridgeStatus::Connected
                } else {
                    BridgeStatus::Idle
                };
            }
        }
        self.emit_state(app);
        self.get_bridge_state()
    }

    pub fn set_echo_only_mode(&self, app: &AppHandle<Wry>, enabled: bool) -> BridgeState {
        if let Ok(mut st) = self.state.write() {
            st.echo_only_mode = enabled;
        }
        self.touch_activity();
        self.emit_state(app);
        self.get_bridge_state()
    }

    // -----------------------------------------------------------------------
    // BLE Scan, Pair, Connect, Disconnect, GATT Dump
    // -----------------------------------------------------------------------

    pub async fn scan_ble_devices(&self, timeout_secs: Option<f64>) -> Result<Vec<BleDeviceInfo>, String> {
        self.scan_ble_devices_with_stop(timeout_secs, None).await
    }

    async fn scan_ble_devices_with_stop(
        &self,
        timeout_secs: Option<f64>,
        stop_handle: Option<BleStopHandle>,
    ) -> Result<Vec<BleDeviceInfo>, String> {
        let cfg = self.get_config();
        let timeout = timeout_secs.unwrap_or(cfg.scan_timeout_secs);
        let devices =
            ble_winrt::scan_ble_devices_with_stop(timeout, cfg.name_filter, stop_handle).await?;

        if let Ok(mut cache) = self.scan_rssi_cache.write() {
            if cache.len() > MAX_SCAN_RSSI_CACHE {
                cache.clear();
            }
            for dev in &devices {
                if let Some(rssi) = dev.rssi {
                    cache.insert(dev.address.to_uppercase(), rssi);
                }
            }
        }
        Ok(devices)
    }

    pub async fn pair_ble_device(
        &self,
        app: &AppHandle<Wry>,
        address: String,
        pin: Option<String>,
    ) -> Result<PairDeviceResult, String> {
        // Stop any active reconnect loop before pairing so PairAsync never collides with GATT
        let _ = self.stop_bridge(app).await;

        let res = ble_winrt::pair_ble_device(address.clone(), pin).await?;
        if let Ok(mut st) = self.state.write() {
            if st
                .connection
                .address
                .as_deref()
                .is_some_and(|a| a.eq_ignore_ascii_case(&address))
                || st.connection.address.is_none()
            {
                st.connection.pairing_state = res.pairing_state;
            }
        }
        self.emit_state(app);
        Ok(res)
    }

    pub async fn dump_gatt_services(&self) -> Result<Vec<GattServiceDump>, String> {
        let target_address = {
            let st = self.get_bridge_state();
            let cfg = self.get_config();
            st.connection.address.or(cfg.pinned_address)
        };

        let address = match target_address {
            Some(addr) => addr,
            None => {
                let devices = self.scan_ble_devices(Some(5.0)).await?;
                let best = ble_winrt::select_best_di2_candidate(&devices).ok_or_else(|| {
                    "No Shimano Di2 device found during GATT scan. Wake the rear derailleur or pin a MAC address."
                        .to_string()
                })?;
                best.address
            }
        };

        let dump = ble_winrt::dump_gatt_services(address).await?;
        if let Ok(mut guard) = self.cached_gatt.write() {
            *guard = dump.clone();
        }
        Ok(dump)
    }

    pub async fn start_bridge(self: &Arc<Self>, app: &AppHandle<Wry>) -> Result<BridgeState, String> {
        let cfg = self.get_config();
        self.launch_bridge_loop(app, cfg.pinned_address, cfg.pinned_device_name)
            .await;
        Ok(self.get_bridge_state())
    }

    pub async fn connect_ble_device(
        self: &Arc<Self>,
        app: &AppHandle<Wry>,
        address: String,
        device_name: Option<String>,
    ) -> Result<BridgeState, String> {
        // Validate MAC format immediately
        let addr_num = ble_winrt::parse_ble_address(&address)?;
        let formatted_addr = ble_winrt::format_ble_address(addr_num);

        // Persist as pinned device so reconnects & restarts find it right away
        let mut cfg = self.get_config();
        cfg.pinned_address = Some(formatted_addr.clone());
        if device_name.is_some() {
            cfg.pinned_device_name = device_name.clone();
        }
        let _ = self.save_config(app, cfg);

        self.launch_bridge_loop(app, Some(formatted_addr), device_name)
            .await;
        Ok(self.get_bridge_state())
    }

    pub async fn stop_bridge(&self, app: &AppHandle<Wry>) -> Result<BridgeState, String> {
        self.stop_bridge_with_reason(app, None).await
    }

    async fn stop_bridge_with_reason(
        &self,
        app: &AppHandle<Wry>,
        reason: Option<String>,
    ) -> Result<BridgeState, String> {
        {
            let mut guard = self.bridge_runner.lock().await;
            Self::stop_runner_locked(&mut guard).await;
        }
        self.connected_flag.store(false, Ordering::SeqCst);

        if let Ok(mut st) = self.state.write() {
            st.status = BridgeStatus::Idle;
            st.connection.characteristic_uuid = None;
            st.connection.connected_at_ms = None;
            st.connection.last_error = reason;
        }
        self.emit_state(app);
        self.idle_notify.notify_one();
        Ok(self.get_bridge_state())
    }

    pub async fn disconnect_ble_device(&self, app: &AppHandle<Wry>) -> Result<BridgeState, String> {
        self.stop_bridge(app).await
    }

    /// Gracefully stop an active runner while the caller holds `self.bridge_runner` mutex.
    /// Waits up to `BLE_TEARDOWN_TIMEOUT` (~2.5s) for the WinRT `spawn_blocking` session to
    /// finish cleanup (including `WriteCCCD(None)` and `Close()`) before falling back to abort,
    /// so an old session can never clobber a newly starting BLE connection.
    async fn stop_runner_locked(slot: &mut Option<BridgeRunner>) {
        if let Some(mut runner) = slot.take() {
            runner.stop_flag.store(true, Ordering::SeqCst);
            runner.stop_notify.notify_waiters();
            if let Ok(ble_guard) = runner.active_ble_stop.lock() {
                if let Some(handle) = ble_guard.as_ref() {
                    handle.stop();
                }
            }
            match tokio::time::timeout(BLE_TEARDOWN_TIMEOUT, &mut runner.handle).await {
                Ok(_) => {}
                Err(_) => {
                    tracing::warn!(
                        "BLE runner teardown exceeded {:.1}s — aborting task.",
                        BLE_TEARDOWN_TIMEOUT.as_secs_f64()
                    );
                    runner.handle.abort();
                    let _ = runner.handle.await;
                }
            }
        }
    }

    async fn launch_bridge_loop(
        self: &Arc<Self>,
        app: &AppHandle<Wry>,
        explicit_address: Option<String>,
        explicit_name: Option<String>,
    ) {
        // Hold `bridge_runner` mutex across BOTH stop and spawn so two concurrent
        // `start_bridge` / `connect_ble_device` calls can never spawn zombie reconnect loops.
        let mut guard = self.bridge_runner.lock().await;
        Self::stop_runner_locked(&mut guard).await;

        self.touch_activity();

        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_notify = Arc::new(Notify::new());
        let active_ble_stop: Arc<std::sync::Mutex<Option<BleStopHandle>>> =
            Arc::new(std::sync::Mutex::new(None));

        let engine = Arc::clone(self);
        let app_clone = app.clone();
        let stop_clone = Arc::clone(&stop_flag);
        let notify_clone = Arc::clone(&stop_notify);
        let ble_stop_slot = Arc::clone(&active_ble_stop);

        let handle = tauri::async_runtime::spawn(async move {
            engine
                .run_reconnect_loop(
                    app_clone,
                    explicit_address,
                    explicit_name,
                    stop_clone,
                    notify_clone,
                    ble_stop_slot,
                )
                .await;
        });

        *guard = Some(BridgeRunner {
            stop_flag,
            stop_notify,
            active_ble_stop,
            handle,
        });
    }

    async fn run_reconnect_loop(
        self: Arc<Self>,
        app: AppHandle<Wry>,
        explicit_address: Option<String>,
        explicit_name: Option<String>,
        stop_flag: Arc<AtomicBool>,
        stop_notify: Arc<Notify>,
        active_ble_stop: Arc<std::sync::Mutex<Option<BleStopHandle>>>,
    ) {
        let mut backoff_secs: u64 = 2;
        let mut has_connected_once = false;

        while !stop_flag.load(Ordering::SeqCst) {
            let cfg = self.get_config();
            let desired_addr = explicit_address
                .clone()
                .or_else(|| cfg.pinned_address.clone());
            let mut desired_name = explicit_name
                .clone()
                .or_else(|| cfg.pinned_device_name.clone());

            // Step 1: Discover if no address is pinned
            let target_addr = match desired_addr {
                Some(addr) => addr,
                None => {
                    if let Ok(mut st) = self.state.write() {
                        st.status = if has_connected_once {
                            BridgeStatus::Reconnecting
                        } else {
                            BridgeStatus::Scanning
                        };
                        st.connection.last_error = None;
                    }
                    self.emit_state(&app);

                    let scan_stop = BleStopHandle::new();
                    if let Ok(mut slot) = active_ble_stop.lock() {
                        *slot = Some(scan_stop.clone());
                    }
                    if stop_flag.load(Ordering::SeqCst) {
                        scan_stop.stop();
                    }

                    let scan_res = self
                        .scan_ble_devices_with_stop(Some(cfg.scan_timeout_secs), Some(scan_stop))
                        .await;
                    if let Ok(mut slot) = active_ble_stop.lock() {
                        *slot = None;
                    }

                    if stop_flag.load(Ordering::SeqCst) {
                        break;
                    }

                    match scan_res {
                        Ok(devices) => {
                            if let Some(best) = ble_winrt::select_best_di2_candidate(&devices) {
                                desired_name = best.name.clone().or(desired_name);
                                if let Ok(mut st) = self.state.write() {
                                    st.connection.last_scan_rssi = best.rssi;
                                    st.connection.address = Some(best.address.clone());
                                    st.connection.device_name = desired_name.clone();
                                    st.connection.pairing_state = match best.is_paired {
                                        Some(true) => PairingState::Paired,
                                        Some(false) => PairingState::NotPaired,
                                        None => PairingState::Unknown,
                                    };
                                }
                                best.address
                            } else {
                                if let Ok(mut st) = self.state.write() {
                                    st.status = BridgeStatus::Reconnecting;
                                    st.connection.last_error = Some(
                                        "Shimano Di2 not found yet — wake the rear derailleur (press the RD button or shift)."
                                            .to_string(),
                                    );
                                }
                                self.emit_state(&app);
                                sleep_interruptible(
                                    Duration::from_secs(backoff_secs),
                                    &stop_flag,
                                    &stop_notify,
                                )
                                .await;
                                backoff_secs = (backoff_secs + 1).min(5);
                                continue;
                            }
                        }
                        Err(err) => {
                            if let Ok(mut st) = self.state.write() {
                                st.status = BridgeStatus::Error;
                                st.connection.last_error = Some(err);
                            }
                            self.emit_state(&app);
                            sleep_interruptible(
                                Duration::from_secs(backoff_secs),
                                &stop_flag,
                                &stop_notify,
                            )
                            .await;
                            backoff_secs = (backoff_secs + 1).min(5);
                            continue;
                        }
                    }
                }
            };

            if stop_flag.load(Ordering::SeqCst) {
                break;
            }

            // Step 2: Connect and subscribe to D-Fly 00002ac2 indications
            let cached_rssi = self
                .scan_rssi_cache
                .read()
                .ok()
                .and_then(|m| m.get(&target_addr.to_uppercase()).copied());

            if let Ok(mut st) = self.state.write() {
                st.status = if has_connected_once {
                    BridgeStatus::Reconnecting
                } else {
                    BridgeStatus::Connecting
                };
                st.connection.address = Some(target_addr.clone());
                if desired_name.is_some() {
                    st.connection.device_name = desired_name.clone();
                }
                if cached_rssi.is_some() {
                    st.connection.last_scan_rssi = cached_rssi;
                }
                st.connection.last_error = None;
            }
            self.emit_state(&app);

            let (ble_tx, mut ble_rx) = mpsc::unbounded_channel::<BleSessionEvent>();
            let ble_stop = BleStopHandle::new();
            if let Ok(mut slot) = active_ble_stop.lock() {
                *slot = Some(ble_stop.clone());
            }
            if stop_flag.load(Ordering::SeqCst) {
                ble_stop.stop();
                break;
            }

            // Fresh DFlyStateTracker on EVERY reconnect (initial snapshot suppression)
            let mut tracker = DFlyStateTracker::new(cfg.repeat_on_same_state);
            let mut last_session_activity: Option<Instant> = None;

            let addr_for_task = target_addr.clone();
            let name_for_task = desired_name.clone();
            let ble_stop_for_task = ble_stop.clone();

            let listen_task = tokio::spawn(async move {
                ble_winrt::connect_and_listen(
                    addr_for_task,
                    name_for_task,
                    ble_tx,
                    ble_stop_for_task,
                )
                .await
            });

            loop {
                tokio::select! {
                    biased;
                    _ = stop_notify.notified(), if !stop_flag.load(Ordering::SeqCst) => {
                        if stop_flag.load(Ordering::SeqCst) {
                            ble_stop.stop();
                            break;
                        }
                    }
                    maybe_evt = ble_rx.recv() => {
                        let Some(evt) = maybe_evt else {
                            break;
                        };
                        if stop_flag.load(Ordering::SeqCst) {
                            ble_stop.stop();
                            break;
                        }
                        match evt {
                            BleSessionEvent::Connected(info) => {
                                has_connected_once = true;
                                backoff_secs = 2;
                                last_session_activity = Some(Instant::now());
                                self.touch_activity();
                                self.connected_flag.store(true, Ordering::SeqCst);

                                if let Ok(mut st) = self.state.write() {
                                    st.status = if st.paused {
                                        BridgeStatus::Paused
                                    } else {
                                        BridgeStatus::Connected
                                    };
                                    st.connection.address = Some(info.address);
                                    st.connection.device_name = info.device_name;
                                    st.connection.characteristic_uuid = Some(info.characteristic_uuid);
                                    st.connection.pairing_state = info.pairing_state;
                                    st.connection.battery_percent = info.battery_percent;
                                    st.connection.model_number = info.model_number;
                                    st.connection.firmware_revision = info.firmware_revision;
                                    st.connection.connected_at_ms = Some(now_ms());
                                    st.connection.last_error = None;
                                }
                                self.emit_state(&app);
                            }
                            BleSessionEvent::InitialSnapshot(bytes) => {
                                let ts = now_ms();
                                // Seed tracker baseline (returns empty vec — zero phantom shifts)
                                let _ = tracker.process_packet(&bytes);
                                if let Some(snap) = DFlyStateTracker::snapshot_from_packet(&bytes, ts) {
                                    if let Ok(mut st) = self.state.write() {
                                        st.channel_snapshot = Some(snap.clone());
                                    }
                                    let _ = app.emit(events::CHANNEL_SNAPSHOT, &snap);
                                    self.emit_state(&app);
                                }
                                self.record_and_emit_packet(
                                    &app,
                                    RawPacketPayload {
                                        direction: "rx".to_string(),
                                        hex: DFlyStateTracker::format_hex(&bytes),
                                        formatted: format!(
                                            "snapshot {}",
                                            DFlyStateTracker::format_channels(&bytes)
                                        ),
                                        timestamp_ms: ts,
                                    },
                                );
                            }
                            BleSessionEvent::Packet(bytes) => {
                                last_session_activity = Some(Instant::now());
                                self.touch_activity();
                                let ts = now_ms();
                                // Sync live repeat_on_same_state preference
                                tracker.set_repeat_on_same_state(self.get_config().repeat_on_same_state);

                                if let Some(snap) = DFlyStateTracker::snapshot_from_packet(&bytes, ts) {
                                    if let Ok(mut st) = self.state.write() {
                                        st.channel_snapshot = Some(snap.clone());
                                    }
                                    let _ = app.emit(events::CHANNEL_SNAPSHOT, &snap);
                                }

                                self.record_and_emit_packet(
                                    &app,
                                    RawPacketPayload {
                                        direction: "rx".to_string(),
                                        hex: DFlyStateTracker::format_hex(&bytes),
                                        formatted: DFlyStateTracker::format_channels(&bytes),
                                        timestamp_ms: ts,
                                    },
                                );

                                let events_decoded = tracker.process_packet(&bytes);
                                for btn in events_decoded {
                                    let btn_payload = ButtonEventPayload {
                                        channel: btn.channel,
                                        press_type: btn.press_type,
                                        raw_value: btn.raw_value,
                                        timestamp_ms: ts,
                                    };
                                    let _ = app.emit(events::BUTTON_EVENT, &btn_payload);

                                    let queued = QueuedShiftEvent {
                                        event: btn,
                                        enqueued_at: Instant::now(),
                                        is_simulated: false,
                                        reply_tx: None,
                                    };
                                    if self.shift_tx.try_send(queued).is_err() {
                                        tracing::warn!(
                                            "Shift queue full — dropping button event CH{} {:?}",
                                            btn.channel,
                                            btn.press_type
                                        );
                                    }
                                }
                            }
                            BleSessionEvent::Disconnected { reason } => {
                                self.connected_flag.store(false, Ordering::SeqCst);
                                if !stop_flag.load(Ordering::SeqCst) {
                                    if let Ok(mut st) = self.state.write() {
                                        st.status = BridgeStatus::Reconnecting;
                                        st.connection.characteristic_uuid = None;
                                        st.connection.connected_at_ms = None;
                                        st.connection.last_error = reason;
                                    }
                                    self.emit_state(&app);
                                }
                            }
                        }
                    }
                }
            }

            // Ensure the WinRT blocking thread has finished teardown before clearing state or reconnecting
            let session_result = if stop_flag.load(Ordering::SeqCst) {
                ble_stop.stop();
                tokio::time::timeout(BLE_LISTEN_JOIN_TIMEOUT, listen_task)
                    .await
                    .ok()
            } else {
                Some(listen_task.await)
            };

            self.connected_flag.store(false, Ordering::SeqCst);
            if let Ok(mut slot) = active_ble_stop.lock() {
                *slot = None;
            }

            if stop_flag.load(Ordering::SeqCst) {
                break;
            }

            let mut stale_bond = false;
            if let Some(Ok(Err(err_msg))) = session_result {
                stale_bond = err_msg.contains("AccessDenied")
                    || err_msg.contains("Access denied")
                    || err_msg.contains("StaleBond");
                if stale_bond {
                    tracing::warn!("BLE session reported stale Bluetooth bond: {err_msg}");
                } else {
                    tracing::info!("BLE session ended: {err_msg}");
                }
                if let Ok(mut st) = self.state.write() {
                    st.status = if stale_bond {
                        BridgeStatus::Error
                    } else {
                        BridgeStatus::Reconnecting
                    };
                    if stale_bond {
                        st.connection.pairing_state = PairingState::StaleBond;
                    }
                    st.connection.characteristic_uuid = None;
                    st.connection.connected_at_ms = None;
                    st.connection.last_error = Some(err_msg);
                }
                self.emit_state(&app);
            }

            let (rouvy_running, echo_only) = self
                .state
                .read()
                .map(|st| (st.target_health.rouvy_running, st.echo_only_mode))
                .unwrap_or((false, false));
            let idle_mins = self.get_config().idle_disconnect_mins;
            let quiet_elapsed = last_session_activity.map(|t| t.elapsed());
            if should_stop_on_di2_disconnect(
                idle_mins,
                has_connected_once,
                rouvy_running,
                echo_only,
                stale_bond,
                quiet_elapsed,
            ) {
                // Safeguard: verify ROUVY isn't actually open before giving up on reconnecting.
                let fresh_health = self.refresh_target_health_live(&app, false).await;
                if fresh_health.as_ref().is_some_and(|h| h.rouvy_running) {
                    tracing::debug!(
                        "Continuing BLE reconnect — live check confirmed ROUVY is running."
                    );
                } else {
                    tracing::info!(
                        "Di2 disconnected while ROUVY was not running and idle — stopping bridge to save Di2 battery."
                    );
                    stop_flag.store(true, Ordering::SeqCst);
                    if let Ok(mut st) = self.state.write() {
                        st.status = BridgeStatus::Idle;
                        st.connection.characteristic_uuid = None;
                        st.connection.connected_at_ms = None;
                        st.connection.last_error = Some(
                            "Di2 went to sleep while ROUVY was closed. Wake Di2 and click Reconnect when ready."
                                .to_string(),
                        );
                    }
                    self.emit_state(&app);
                    self.idle_notify.notify_one();
                    break;
                }
            }

            let wait_secs = if stale_bond { 10 } else { backoff_secs };
            sleep_interruptible(Duration::from_secs(wait_secs), &stop_flag, &stop_notify).await;
            backoff_secs = (backoff_secs + 1).min(5);
        }
    }

    // -----------------------------------------------------------------------
    // Shift Execution Pipeline (Real BLE + Hardware-Free Simulation)
    // -----------------------------------------------------------------------

    async fn execute_queued_event(
        &self,
        app: &AppHandle<Wry>,
        item: QueuedShiftEvent,
    ) -> Option<(tokio::sync::oneshot::Sender<ShiftEventPayload>, ShiftEventPayload)> {
        let ts = now_ms();
        let cfg = self.get_config();
        let state = self.get_bridge_state();
        let profile = active_profile(&cfg);

        // Drop stale or post-disconnect hardware events cleanly
        if !item.is_simulated {
            if item.enqueued_at.elapsed() > STALE_EVENT_THRESHOLD {
                tracing::debug!(
                    "Dropping stale Di2 event CH{} ({:?}) aged {:?}",
                    item.event.channel,
                    item.event.press_type,
                    item.enqueued_at.elapsed()
                );
                return None;
            }
            if !self.connected_flag.load(Ordering::SeqCst) {
                tracing::debug!("Dropping queued Di2 event after disconnect.");
                return None;
            }
        }

        let Some(cmd) = dispatcher::resolve_command(&item.event, profile) else {
            let payload = ShiftEventPayload {
                channel: item.event.channel,
                press_type: item.event.press_type,
                direction: ShiftDirection::None,
                steps: 0,
                key_name: String::new(),
                label: format!("CH{} unmapped", item.event.channel),
                dispatched: false,
                suppressed_reason: Some("Gesture is set to None".to_string()),
                target_window: state.target_health.foreground_window_title,
                timestamp_ms: ts,
            };
            let _ = app.emit(events::SHIFT_EVENT, &payload);
            return item.reply_tx.map(|tx| (tx, payload));
        };

        // Evaluate suppression guards (echo-only -> paused -> UIPI -> focus guard)
        let mut target_window_override: Option<String> = None;
        let fg = if !state.echo_only_mode && !state.paused {
            let target_proc = cfg.target_process_name.clone();
            let fg_res = tokio::task::spawn_blocking(move || {
                win32_input::inspect_foreground_for_dispatch(&target_proc)
            })
            .await
            .ok();
            if let Some(ref f) = fg_res {
                if f.target_focused != state.target_health.rouvy_focused
                    || (f.target_focused && !state.target_health.rouvy_running)
                {
                    self.window_signal.signal(false);
                }
                target_window_override = f
                    .foreground_window_title
                    .clone()
                    .or(f.foreground_process_name.clone());
            }
            fg_res
        } else {
            None
        };

        let suppressed_reason = evaluate_suppression_guard(
            state.echo_only_mode,
            state.paused,
            cfg.rouvy_focus_guard,
            &cfg.target_process_name,
            fg.as_ref(),
            &state.target_health,
        );

        let fresh_state = self.get_bridge_state();
        let target_window = target_window_override.or_else(|| {
            fresh_state
                .target_health
                .foreground_window_title
                .clone()
                .or(fresh_state.target_health.foreground_process_name.clone())
        });

        let payload = if let Some(reason) = suppressed_reason {
            ShiftEventPayload {
                channel: cmd.channel,
                press_type: cmd.press_type,
                direction: cmd.direction,
                steps: cmd.count,
                key_name: cmd.key_name,
                label: cmd.label,
                dispatched: false,
                suppressed_reason: Some(reason),
                target_window,
                timestamp_ms: ts,
            }
        } else {
            match win32_input::press_key(
                &cmd.key_name,
                cmd.count,
                cfg.hold_ms,
                cfg.gap_ms,
                cfg.use_scancode_mode,
            )
            .await
            {
                Ok(()) => {
                    self.record_and_emit_packet(
                        app,
                        RawPacketPayload {
                            direction: "tx".to_string(),
                            hex: String::new(),
                            formatted: format!("TX '{}' x{} ({})", cmd.key_name, cmd.count, cmd.label),
                            timestamp_ms: now_ms(),
                        },
                    );
                    ShiftEventPayload {
                        channel: cmd.channel,
                        press_type: cmd.press_type,
                        direction: cmd.direction,
                        steps: cmd.count,
                        key_name: cmd.key_name,
                        label: cmd.label,
                        dispatched: true,
                        suppressed_reason: None,
                        target_window,
                        timestamp_ms: ts,
                    }
                }
                Err(err) => ShiftEventPayload {
                    channel: cmd.channel,
                    press_type: cmd.press_type,
                    direction: cmd.direction,
                    steps: cmd.count,
                    key_name: cmd.key_name,
                    label: cmd.label,
                    dispatched: false,
                    suppressed_reason: Some(err),
                    target_window,
                    timestamp_ms: ts,
                },
            }
        };

        if let Ok(mut st) = self.state.write() {
            if payload.dispatched {
                st.shifts_this_session = st.shifts_this_session.saturating_add(1);
            }
            st.last_shift = Some(payload.clone());
        }

        let _ = app.emit(events::SHIFT_EVENT, &payload);
        self.emit_state(app);

        item.reply_tx.map(|tx| (tx, payload))
    }

    /// Simulate a D-Fly button click without physical Di2 hardware. Runs through the exact real
    /// `dispatcher`, `raw-packet`, `channel-snapshot`, `button-event`, and `shift-event` pipeline.
    pub async fn simulate_button_event(
        &self,
        app: &AppHandle<Wry>,
        channel: u8,
        press_type: PressType,
    ) -> Result<ShiftEventPayload, String> {
        if !(1..=4).contains(&channel) {
            return Err(format!(
                "Invalid D-Fly channel {channel} (expected 1..=4)."
            ));
        }

        let ts = now_ms();
        let press_bit = match press_type {
            PressType::Short => DFLY_SHORT_PRESS,
            PressType::Long => DFLY_LONG_PRESS,
            PressType::Double => DFLY_DOUBLE_PRESS,
        };
        let counter = self.sim_counter.fetch_add(1, Ordering::Relaxed);
        let raw_val = press_bit | (counter & 0x0F);

        let mut pkt = [counter, 0x00, 0x00, DFLY_UNMAPPED, DFLY_UNMAPPED];
        pkt[channel as usize] = raw_val;

        if let Some(snap) = DFlyStateTracker::snapshot_from_packet(&pkt, ts) {
            if let Ok(mut st) = self.state.write() {
                st.channel_snapshot = Some(snap.clone());
            }
            let _ = app.emit(events::CHANNEL_SNAPSHOT, &snap);
        }

        self.record_and_emit_packet(
            app,
            RawPacketPayload {
                direction: "rx".to_string(),
                hex: DFlyStateTracker::format_hex(&pkt),
                formatted: format!("SIM {}", DFlyStateTracker::format_channels(&pkt)),
                timestamp_ms: ts,
            },
        );

        let btn = ButtonEvent {
            channel,
            press_type,
            raw_value: raw_val,
        };

        let _ = app.emit(
            events::BUTTON_EVENT,
            &ButtonEventPayload {
                channel: btn.channel,
                press_type: btn.press_type,
                raw_value: btn.raw_value,
                timestamp_ms: ts,
            },
        );

        let (reply_tx, reply_rx) = tokio::sync::oneshot::channel();
        self.shift_tx
            .send(QueuedShiftEvent {
                event: btn,
                enqueued_at: Instant::now(),
                is_simulated: true,
                reply_tx: Some(reply_tx),
            })
            .await
            .map_err(|_| "Shift execution worker is unavailable.".to_string())?;

        reply_rx
            .await
            .map_err(|_| "Simulated shift execution was cancelled.".to_string())
    }

    /// Wait `delay_secs` (default 3s) then inject Shift Down followed by Shift Up to test ROUVY
    /// (or Notepad) keyboard reception.
    pub async fn run_test_shift(
        &self,
        app: &AppHandle<Wry>,
        delay_secs: Option<u8>,
        ignore_focus_guard: Option<bool>,
    ) -> Result<TestShiftResult, String> {
        let wait_secs = u64::from(delay_secs.unwrap_or(3).min(10));
        if wait_secs > 0 {
            tokio::time::sleep(Duration::from_secs(wait_secs)).await;
        }

        let cfg = self.get_config();
        let target_proc = cfg.target_process_name.clone();
        let focus_guard = cfg.rouvy_focus_guard;
        let health = tokio::task::spawn_blocking(move || {
            win32_input::inspect_target_window_health(&target_proc, focus_guard)
        })
        .await
        .map_err(|e| format!("Failed to inspect target window: {e}"))?;

        self.update_target_health(app, health.clone());

        let bypass_guard = ignore_focus_guard.unwrap_or(false);
        let fg_check = {
            let target_proc = cfg.target_process_name.clone();
            tokio::task::spawn_blocking(move || {
                win32_input::inspect_foreground_for_dispatch(&target_proc)
            })
            .await
            .ok()
        };

        let fg_uipi_blocked = fg_check
            .as_ref()
            .is_some_and(|c| c.foreground_uipi_blocked)
            || (health.uipi_mismatch && health.rouvy_focused);

        if fg_uipi_blocked && (health.rouvy_focused || bypass_guard || !cfg.rouvy_focus_guard) {
            return Ok(TestShiftResult {
                success: false,
                target_window_title: health.foreground_window_title,
                target_process_name: health.foreground_process_name,
                uipi_blocked: true,
                message: "Blocked by Windows UIPI: the focused window is running elevated as Administrator. Click 'Relaunch as Admin' or focus a standard window.".to_string(),
            });
        }

        if !bypass_guard && cfg.rouvy_focus_guard && !health.rouvy_focused {
            let fg_proc = health
                .foreground_process_name
                .as_deref()
                .unwrap_or("unknown");
            let msg = format!(
                "Focus Guard prevented test shift because {} is not focused (focused: {fg_proc}). Focus ROUVY or run with Focus Guard bypass.",
                cfg.target_process_name
            );
            return Ok(TestShiftResult {
                success: false,
                target_window_title: health.foreground_window_title,
                target_process_name: health.foreground_process_name,
                uipi_blocked: false,
                message: msg,
            });
        }

        let profile = active_profile(&cfg);
        let (first_key, second_key) = if profile.swap {
            (&profile.shift_up_key, &profile.shift_down_key)
        } else {
            (&profile.shift_down_key, &profile.shift_up_key)
        };

        for (idx, (key, dir)) in [
            (first_key, if profile.swap { ShiftDirection::Up } else { ShiftDirection::Down }),
            (second_key, if profile.swap { ShiftDirection::Down } else { ShiftDirection::Up }),
        ]
        .into_iter()
        .enumerate()
        {
            if let Err(err) = win32_input::press_key(
                key,
                1,
                cfg.hold_ms,
                cfg.gap_ms,
                cfg.use_scancode_mode,
            )
            .await
            {
                let uipi_blocked = err.contains("UIPI") || err.contains("winerror=5");
                return Ok(TestShiftResult {
                    success: false,
                    target_window_title: health.foreground_window_title,
                    target_process_name: health.foreground_process_name,
                    uipi_blocked,
                    message: err,
                });
            }

            let ts = now_ms();
            let dir_str = match dir {
                ShiftDirection::Down => "SHIFT DOWN",
                ShiftDirection::Up => "SHIFT UP",
                _ => "KEY",
            };
            self.record_and_emit_packet(
                app,
                RawPacketPayload {
                    direction: "tx".to_string(),
                    hex: String::new(),
                    formatted: format!("TEST TX '{key}' x1 ({dir_str})"),
                    timestamp_ms: ts,
                },
            );
            let shift_pl = ShiftEventPayload {
                channel: (idx + 1) as u8,
                press_type: PressType::Short,
                direction: dir,
                steps: 1,
                key_name: key.clone(),
                label: format!("Test Shift -> {dir_str} ({key})"),
                dispatched: true,
                suppressed_reason: None,
                target_window: health.foreground_window_title.clone(),
                timestamp_ms: ts,
            };
            let _ = app.emit(events::SHIFT_EVENT, &shift_pl);

            if idx == 0 {
                tokio::time::sleep(Duration::from_millis(650)).await;
            }
        }

        let target_desc = health
            .foreground_window_title
            .as_deref()
            .or(health.foreground_process_name.as_deref())
            .unwrap_or("active window");

        Ok(TestShiftResult {
            success: true,
            target_window_title: health.foreground_window_title.clone(),
            target_process_name: health.foreground_process_name.clone(),
            uipi_blocked: false,
            message: format!(
                "Sent '{first_key}' then '{second_key}' to '{target_desc}' successfully."
            ),
        })
    }

    // -----------------------------------------------------------------------
    // Diagnostics & Self-Test Commands
    // -----------------------------------------------------------------------

    pub async fn get_target_window_health(&self, app: &AppHandle<Wry>) -> TargetWindowHealth {
        let cfg = self.get_config();
        let target_proc = cfg.target_process_name;
        let focus_guard = cfg.rouvy_focus_guard;
        let health = tokio::task::spawn_blocking(move || {
            win32_input::inspect_target_window_health(&target_proc, focus_guard)
        })
        .await
        .unwrap_or_else(|_| self.get_bridge_state().target_health);

        self.update_target_health(app, health.clone());
        health
    }

    pub fn run_self_test(&self) -> SelfTestReport {
        let mut checks = Vec::new();
        checks.extend(win32_input::run_win32_self_checks());
        checks.extend(protocol::run_protocol_self_checks());
        checks.extend(dispatcher::run_dispatcher_self_checks());

        let cfg = self.get_config();
        let cfg_res = config::validate_config(&cfg);
        checks.push(crate::ipc_types::SelfTestCheck {
            name: "Active Configuration Validation".to_string(),
            passed: cfg_res.is_ok(),
            detail: match cfg_res {
                Ok(()) => format!(
                    "Profile '{}' and {} configured profiles valid.",
                    cfg.active_profile_id,
                    cfg.profiles.len()
                ),
                Err(e) => e,
            },
        });

        let all_passed = checks.iter().all(|c| c.passed);
        SelfTestReport {
            all_passed,
            checks,
            timestamp_ms: now_ms(),
        }
    }

    pub fn export_diagnostic_bundle(&self, app: &AppHandle<Wry>) -> DiagnosticBundle {
        let mut self_test = self.run_self_test();
        let log_path = config::log_file_path();
        self_test.checks.push(crate::ipc_types::SelfTestCheck {
            name: "Diagnostic Log File".to_string(),
            passed: true,
            detail: format!("Persistent log file: {}", log_path.display()),
        });
        let gatt_services = self
            .cached_gatt
            .read()
            .map(|g| g.clone())
            .unwrap_or_default();
        let recent_packets = self
            .recent_packets
            .read()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default();

        DiagnosticBundle {
            app_version: app.package_info().version.to_string(),
            os_version: win32_input::os_version_string(),
            generated_at_ms: now_ms(),
            bridge_state: self.get_bridge_state(),
            config: self.get_config(),
            self_test,
            gatt_services,
            recent_packets,
        }
    }

    // -----------------------------------------------------------------------
    // Mini-HUD Window Control (Focus-Safe & Debounced Position Persistence)
    // -----------------------------------------------------------------------

    /// Initial HUD configuration called at startup.
    pub fn apply_hud_window_settings(
        &self,
        app: &AppHandle<Wry>,
        cfg: &AppConfig,
    ) -> Result<(), String> {
        self.apply_hud_window_settings_diff(app, None, cfg)
    }

    fn apply_hud_window_settings_diff(
        &self,
        app: &AppHandle<Wry>,
        prev: Option<&AppConfig>,
        cfg: &AppConfig,
    ) -> Result<(), String> {
        let Some(hud) = app.get_webview_window("hud") else {
            return Ok(());
        };

        let force_init = prev.is_none();
        let _ = win32_input::apply_hud_noactivate(&hud);

        let scale_changed = force_init
            || prev.is_some_and(|p| (p.hud_scale - cfg.hud_scale).abs() > f64::EPSILON);
        if scale_changed {
            let scale = cfg.hud_scale.clamp(0.7, 1.8);
            let width = (BASE_HUD_WIDTH * scale).round();
            let height = (BASE_HUD_HEIGHT * scale).round();
            let _ = hud.set_size(LogicalSize::new(width, height));
        }

        let pos_changed = force_init || prev.is_some_and(|p| p.hud_position != cfg.hud_position);
        if pos_changed {
            if let Some([x, y]) = cfg.hud_position {
                if let Some((clamped_x, clamped_y)) = clamp_hud_position_to_monitors(&hud, x, y) {
                    let _ = hud.set_position(PhysicalPosition::new(clamped_x, clamped_y));
                }
            }
        }

        let click_through_changed =
            force_init || prev.is_some_and(|p| p.hud_click_through != cfg.hud_click_through);
        if click_through_changed {
            let _ = hud.set_ignore_cursor_events(cfg.hud_click_through);
        }

        let visibility_changed =
            force_init || prev.is_some_and(|p| p.hud_enabled != cfg.hud_enabled);
        if visibility_changed {
            if cfg.hud_enabled {
                let _ = win32_input::show_hud_noactivate(&hud);
            } else {
                let _ = win32_input::hide_hud(&hud);
                let _ = hud.hide();
            }
        }
        Ok(())
    }

    pub fn set_hud_visible(&self, app: &AppHandle<Wry>, visible: bool) -> Result<(), String> {
        let mut cfg = self.get_config();
        cfg.hud_enabled = visible;
        self.save_config(app, cfg)?;
        if let Some(hud) = app.get_webview_window("hud") {
            if visible {
                let _ = win32_input::show_hud_noactivate(&hud);
            } else {
                let _ = win32_input::hide_hud(&hud);
                let _ = hud.hide();
            }
        }
        Ok(())
    }

    pub fn set_hud_click_through(
        &self,
        app: &AppHandle<Wry>,
        enabled: bool,
    ) -> Result<(), String> {
        let mut cfg = self.get_config();
        cfg.hud_click_through = enabled;
        self.save_config(app, cfg)?;
        Ok(())
    }

    pub fn update_hud_appearance(
        &self,
        app: &AppHandle<Wry>,
        scale: f64,
        opacity: f64,
    ) -> Result<(), String> {
        let mut cfg = self.get_config();
        if scale.is_finite() {
            cfg.hud_scale = scale.clamp(0.7, 1.8);
        }
        if opacity.is_finite() {
            cfg.hud_opacity = opacity.clamp(0.35, 1.0);
        }
        self.save_config(app, cfg)?;
        Ok(())
    }

    /// Record a Mini-HUD window move in memory immediately and persist to disk after a
    /// 450ms debounce off the UI thread (never calling `sync_all()` per move pixel).
    pub fn save_hud_position(self: &Arc<Self>, x: i32, y: i32) {
        // Ignore Windows minimized / sentinel coordinates (e.g. -32000, -32000)
        if x <= -16_000 || y <= -16_000 {
            return;
        }

        if let Ok(mut cfg) = self.config.write() {
            if cfg.hud_position == Some([x, y]) {
                return;
            }
            cfg.hud_position = Some([x, y]);
        }

        if let Ok(mut pending) = self.pending_hud_pos.lock() {
            *pending = Some([x, y]);
        }

        let seq = self.hud_pos_seq.fetch_add(1, Ordering::SeqCst) + 1;
        let engine = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(HUD_MOVE_DEBOUNCE).await;
            if engine.hud_pos_seq.load(Ordering::SeqCst) != seq {
                return;
            }
            let has_pending = engine
                .pending_hud_pos
                .lock()
                .ok()
                .and_then(|mut g| g.take())
                .is_some();
            if !has_pending {
                return;
            }
            let snapshot = engine.get_config();
            let _ = tokio::task::spawn_blocking(move || {
                if let Err(err) = config::save_config(&snapshot) {
                    tracing::warn!("Failed to persist debounced HUD position: {err}");
                }
            })
            .await;
        });
    }

    /// Flush any pending debounced HUD position synchronously before exiting.
    pub fn flush_pending_hud_position(&self) {
        let has_pending = self
            .pending_hud_pos
            .lock()
            .ok()
            .and_then(|mut g| g.take())
            .is_some();
        if has_pending {
            let snapshot = self.get_config();
            let _ = config::save_config(&snapshot);
        }
    }
}

fn should_prompt_outdoor_exit_for(
    outdoor_restore_reminder: bool,
    used_indoor_paddle_mode: bool,
    active_profile: &ShiftProfile,
) -> bool {
    outdoor_restore_reminder && (used_indoor_paddle_mode || active_profile.uses_main_paddles())
}

/// Rule 1: If Di2 drops on its own while ROUVY is closed and no recent session activity occurred,
/// treat it as Di2 auto-sleeping and stop reconnecting to avoid waking/draining Di2.
fn should_stop_on_di2_disconnect(
    idle_disconnect_mins: u32,
    has_connected_once: bool,
    rouvy_running: bool,
    echo_only_mode: bool,
    stale_bond: bool,
    quiet_elapsed: Option<Duration>,
) -> bool {
    if idle_disconnect_mins == 0
        || !has_connected_once
        || rouvy_running
        || echo_only_mode
        || stale_bond
    {
        return false;
    }
    quiet_elapsed.is_some_and(|d| d >= Duration::from_secs(SLEEP_DISCONNECT_QUIET_SECS))
}

/// Rule 2: Compute how long to wait before auto-disconnecting BLE on idle while ROUVY is closed.
/// Returns `None` when the timer should stay disarmed (off, bridge idle, ROUVY running, or echo-only).
fn compute_next_idle_disconnect_wait(
    idle_disconnect_mins: u32,
    bridge_running: bool,
    rouvy_running: bool,
    echo_only_mode: bool,
    idle_elapsed: Duration,
) -> Option<Duration> {
    if idle_disconnect_mins == 0 || !bridge_running || rouvy_running || echo_only_mode {
        return None;
    }
    let threshold = Duration::from_secs(u64::from(idle_disconnect_mins) * 60);
    Some(threshold.saturating_sub(idle_elapsed))
}

fn evaluate_suppression_guard(
    echo_only_mode: bool,
    paused: bool,
    rouvy_focus_guard: bool,
    target_process_name: &str,
    fg: Option<&win32_input::ForegroundDispatchCheck>,
    fallback_health: &TargetWindowHealth,
) -> Option<String> {
    if echo_only_mode {
        return Some("Echo-only mode (Safe Test Pad)".to_string());
    }
    if paused {
        return Some("Shifting paused".to_string());
    }
    if let Some(fg) = fg {
        if fg.foreground_uipi_blocked {
            if fg.target_focused {
                return Some(
                    "Blocked by Windows UIPI (ROUVY is running as Administrator)".to_string(),
                );
            }
            if !rouvy_focus_guard {
                return Some(
                    "Blocked by Windows UIPI (active window is running as Administrator)"
                        .to_string(),
                );
            }
            return Some(format!("Focus Guard: {target_process_name} is not focused"));
        }
        if rouvy_focus_guard && !fg.target_focused {
            return Some(format!("Focus Guard: {target_process_name} is not focused"));
        }
        return None;
    }

    if fallback_health.uipi_mismatch && (fallback_health.rouvy_focused || !rouvy_focus_guard) {
        return Some(
            "Blocked by Windows UIPI (target window is running as Administrator)".to_string(),
        );
    }
    if rouvy_focus_guard && !fallback_health.rouvy_focused {
        return Some(format!("Focus Guard: {target_process_name} is not focused"));
    }
    None
}

fn clamp_position_to_rects(
    monitors: &[(i32, i32, u32, u32)],
    primary_origin: Option<(i32, i32)>,
    x: i32,
    y: i32,
) -> Option<(i32, i32)> {
    if x <= -16_000 || y <= -16_000 {
        return None;
    }
    if monitors.is_empty() {
        return Some((x, y));
    }

    for &(mx, my, width, height) in monitors {
        let right = mx + width as i32;
        let bottom = my + height as i32;
        if x >= mx - 100 && x <= right - 40 && y >= my - 20 && y <= bottom - 30 {
            return Some((x, y));
        }
    }

    let (px, py) = primary_origin.or_else(|| monitors.first().map(|&(mx, my, _, _)| (mx, my)))?;
    Some((px + 48, py + 48))
}

/// Validate a saved physical HUD position against available monitors so a disconnected
/// monitor or Windows minimized sentinel `(-32000, -32000)` never strands the HUD off-screen.
fn clamp_hud_position_to_monitors(
    hud: &tauri::WebviewWindow,
    x: i32,
    y: i32,
) -> Option<(i32, i32)> {
    if x <= -16_000 || y <= -16_000 {
        return None;
    }
    let Ok(monitors) = hud.available_monitors() else {
        return Some((x, y));
    };
    let rects: Vec<(i32, i32, u32, u32)> = monitors
        .iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            (p.x, p.y, s.width, s.height)
        })
        .collect();
    let primary_origin = hud
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    clamp_position_to_rects(&rects, primary_origin, x, y)
}

async fn sleep_interruptible(duration: Duration, stop_flag: &AtomicBool, stop_notify: &Notify) {
    if stop_flag.load(Ordering::SeqCst) {
        return;
    }
    tokio::select! {
        _ = tokio::time::sleep(duration) => {}
        _ = stop_notify.notified() => {}
    }
}

pub(crate) fn main_window_bg_color(is_dark: bool) -> tauri::window::Color {
    if is_dark {
        tauri::window::Color(0x12, 0x13, 0x15, 0xFF)
    } else {
        tauri::window::Color(0xF7, 0xF7, 0xF5, 0xFF)
    }
}

pub fn apply_main_window_theme(app: &AppHandle<Wry>, pref: ThemePreference) {
    let Some(main_win) = app.get_webview_window("main") else {
        return;
    };
    let is_dark = match pref {
        ThemePreference::Dark => {
            if let Err(err) = main_win.set_theme(Some(tauri::Theme::Dark)) {
                tracing::warn!("Failed to set main window dark theme: {err}");
            }
            true
        }
        ThemePreference::Light => {
            if let Err(err) = main_win.set_theme(Some(tauri::Theme::Light)) {
                tracing::warn!("Failed to set main window light theme: {err}");
            }
            false
        }
        ThemePreference::System => {
            if let Err(err) = main_win.set_theme(None) {
                tracing::warn!("Failed to reset main window theme to system: {err}");
            }
            matches!(main_win.theme(), Ok(tauri::Theme::Dark))
        }
    };
    if let Err(err) = main_win.set_background_color(Some(main_window_bg_color(is_dark))) {
        tracing::warn!("Failed to set main window background color: {err}");
    }
}

pub fn sync_autostart(app: &AppHandle<Wry>, enabled: bool) {
    use tauri_plugin_autostart::ManagerExt;
    let mgr = app.autolaunch();
    let currently_enabled = mgr.is_enabled().unwrap_or(false);
    if currently_enabled == enabled {
        return;
    }
    let res = if enabled { mgr.enable() } else { mgr.disable() };
    if let Err(err) = res {
        tracing::warn!("Failed to update Windows startup autolaunch setting: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_types::{
        default_hood_buttons_profile, default_main_paddles_indoor_profile, HandlebarPosition,
    };

    fn make_health(rouvy_focused: bool, uipi_mismatch: bool) -> TargetWindowHealth {
        TargetWindowHealth {
            rouvy_running: true,
            rouvy_focused,
            foreground_process_name: Some("ROUVY.exe".to_string()),
            foreground_window_title: Some("ROUVY".to_string()),
            bridge_elevated: false,
            rouvy_elevated: Some(uipi_mismatch),
            uipi_mismatch,
            focus_guard_active: true,
            can_inject: !uipi_mismatch && rouvy_focused,
            status_message: String::new(),
        }
    }

    #[test]
    fn test_suppression_guard_precedence() {
        let ok_health = make_health(true, false);
        let unfocused_fg = win32_input::ForegroundDispatchCheck {
            target_focused: false,
            foreground_process_name: Some("chrome.exe".to_string()),
            foreground_window_title: Some("Browser".to_string()),
            foreground_uipi_blocked: true,
        };
        let focused_uipi_fg = win32_input::ForegroundDispatchCheck {
            target_focused: true,
            foreground_process_name: Some("ROUVY.exe".to_string()),
            foreground_window_title: Some("ROUVY".to_string()),
            foreground_uipi_blocked: true,
        };
        let focused_ok_fg = win32_input::ForegroundDispatchCheck {
            target_focused: true,
            foreground_process_name: Some("ROUVY.exe".to_string()),
            foreground_window_title: Some("ROUVY".to_string()),
            foreground_uipi_blocked: false,
        };

        // 1. echo_only_mode takes highest precedence over paused & UIPI
        let r = evaluate_suppression_guard(
            true,
            true,
            true,
            "ROUVY.exe",
            Some(&focused_uipi_fg),
            &ok_health,
        );
        assert!(r.as_deref().is_some_and(|s| s.contains("Echo-only")));

        // 2. paused takes precedence over foreground UIPI / focus checks
        let r = evaluate_suppression_guard(
            false,
            true,
            true,
            "ROUVY.exe",
            Some(&focused_uipi_fg),
            &ok_health,
        );
        assert_eq!(r.as_deref(), Some("Shifting paused"));

        // 3. Focused elevated ROUVY reports UIPI error
        let r = evaluate_suppression_guard(
            false,
            false,
            true,
            "ROUVY.exe",
            Some(&focused_uipi_fg),
            &ok_health,
        );
        assert!(r.as_deref().is_some_and(|s| s.contains("Windows UIPI")));

        // 4. Unfocused elevated window with Focus Guard ON reports Focus Guard instead of UIPI
        let r = evaluate_suppression_guard(
            false,
            false,
            true,
            "ROUVY.exe",
            Some(&unfocused_fg),
            &ok_health,
        );
        assert!(r.as_deref().is_some_and(|s| s.starts_with("Focus Guard")));

        // 5. Unfocused elevated window with Focus Guard OFF reports UIPI
        let r = evaluate_suppression_guard(
            false,
            false,
            false,
            "ROUVY.exe",
            Some(&unfocused_fg),
            &ok_health,
        );
        assert!(r.as_deref().is_some_and(|s| s.contains("Windows UIPI")));

        // 6. Fallback health applies when foreground probe is None
        let bad_health = make_health(false, false);
        let r = evaluate_suppression_guard(false, false, true, "ROUVY.exe", None, &bad_health);
        assert!(r.as_deref().is_some_and(|s| s.starts_with("Focus Guard")));

        // 7. Focused non-elevated ROUVY passes cleanly
        assert_eq!(
            evaluate_suppression_guard(
                false,
                false,
                true,
                "ROUVY.exe",
                Some(&focused_ok_fg),
                &ok_health,
            ),
            None
        );
    }

    #[test]
    fn test_clamp_hud_position_to_rects() {
        let monitors = vec![(0, 0, 1920, 1080), (1920, 0, 1920, 1080)];

        // Windows minimized sentinel must be rejected
        assert_eq!(clamp_position_to_rects(&monitors, Some((0, 0)), -32000, -32000), None);
        assert_eq!(clamp_position_to_rects(&monitors, Some((0, 0)), -16000, 100), None);

        // Empty monitor list keeps provided coordinates
        assert_eq!(clamp_position_to_rects(&[], None, 120, 240), Some((120, 240)));

        // Coordinates within secondary monitor stay unchanged
        assert_eq!(
            clamp_position_to_rects(&monitors, Some((0, 0)), 2100, 300),
            Some((2100, 300))
        );

        // Disconnected off-screen coordinates snap back to primary monitor top-left + margin
        assert_eq!(
            clamp_position_to_rects(&monitors, Some((100, 50)), 4500, 300),
            Some((148, 98))
        );
    }

    #[test]
    fn test_should_prompt_outdoor_exit_rules() {
        let mut hood_prof = default_hood_buttons_profile();
        let indoor_prof = default_main_paddles_indoor_profile();

        // Disabled reminder suppresses prompt regardless of paddle usage
        assert!(!should_prompt_outdoor_exit_for(false, true, &indoor_prof));

        // Default hood buttons with no paddle history does not prompt
        assert!(!should_prompt_outdoor_exit_for(true, false, &hood_prof));

        // Session history of indoor/paddle profile keeps exit prompt active even after switching back
        assert!(should_prompt_outdoor_exit_for(true, true, &hood_prof));

        // Assigning a main paddle under Hood Buttons profile triggers exit prompt
        hood_prof.channels[0]
            .positions
            .push(HandlebarPosition::RightPaddleY);
        assert!(should_prompt_outdoor_exit_for(true, false, &hood_prof));
    }

    #[test]
    fn test_should_stop_on_di2_disconnect_rules() {
        let quiet_60s = Some(Duration::from_secs(60));
        let quiet_59s = Some(Duration::from_secs(59));

        // Disabled (0) never stops on disconnect
        assert!(!should_stop_on_di2_disconnect(
            0, true, false, false, false, quiet_60s
        ));
        // Never stops before a connection actually succeeded in this session
        assert!(!should_stop_on_di2_disconnect(
            10, false, false, false, false, quiet_60s
        ));
        // Keep reconnecting mid-ride when ROUVY is running
        assert!(!should_stop_on_di2_disconnect(
            10, true, true, false, false, quiet_60s
        ));
        // Keep reconnecting during interactive Echo-Only test/mapping
        assert!(!should_stop_on_di2_disconnect(
            10, true, false, true, false, quiet_60s
        ));
        // Stale bond should surface StaleBond error instead of looking like normal sleep
        assert!(!should_stop_on_di2_disconnect(
            10, true, false, false, true, quiet_60s
        ));
        // Drop within 60s of connect/button press still reconnects
        assert!(!should_stop_on_di2_disconnect(
            10, true, false, false, false, quiet_59s
        ));
        assert!(!should_stop_on_di2_disconnect(
            10, true, false, false, false, None
        ));
        // Quiet >= 60s while ROUVY closed stops reconnecting
        assert!(should_stop_on_di2_disconnect(
            10, true, false, false, false, quiet_60s
        ));
    }

    #[test]
    fn test_compute_next_idle_disconnect_wait_rules() {
        let ten_mins = Duration::from_secs(600);
        let under_ten = Duration::from_secs(599);
        let partway = Duration::from_secs(420);

        assert_eq!(
            compute_next_idle_disconnect_wait(0, true, false, false, ten_mins),
            None
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, false, false, false, ten_mins),
            None
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, true, true, false, ten_mins),
            None
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, true, false, true, ten_mins),
            None
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, true, false, false, under_ten),
            Some(Duration::from_secs(1))
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, true, false, false, partway),
            Some(Duration::from_secs(180))
        );
        assert_eq!(
            compute_next_idle_disconnect_wait(10, true, false, false, ten_mins),
            Some(Duration::ZERO)
        );
    }

    #[test]
    fn test_main_window_bg_color() {
        assert_eq!(
            main_window_bg_color(true),
            tauri::window::Color(0x12, 0x13, 0x15, 0xFF)
        );
        assert_eq!(
            main_window_bg_color(false),
            tauri::window::Color(0xF7, 0xF7, 0xF5, 0xFF)
        );
    }
}
