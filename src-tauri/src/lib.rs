//! Tauri v2 Pure Rust entrypoint for Di2 to ROUVY.
//!
//! Registers all 28 Tauri IPC commands, single-instance focus restoration, Windows autostart
//! sync, system tray icon & menu, `WS_EX_NOACTIVATE` Mini-HUD styling, and background workers.

pub mod ble_winrt;
pub mod config;
pub mod dispatcher;
pub mod engine;
pub mod ipc_types;
pub mod protocol;
pub mod tray;
pub mod win32_input;

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, State, WindowEvent, Wry};

use engine::BridgeEngine;
use ipc_types::{
    events, AppConfig, BleDeviceInfo, BridgeState, CloseBehavior, ConfirmClosePayload,
    DiagnosticBundle, GattServiceDump, PairDeviceResult, PressType, SelfTestReport,
    ShiftEventPayload, TargetWindowHealth, TestShiftResult, ThemePreference,
};

// ---------------------------------------------------------------------------
// 28 Tauri Commands (camelCase args mapped automatically by Tauri v2)
// ---------------------------------------------------------------------------

// Lifecycle & State
#[tauri::command]
fn get_bridge_state(engine: State<'_, Arc<BridgeEngine>>) -> BridgeState {
    engine.get_bridge_state()
}

#[tauri::command]
async fn start_bridge(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<BridgeState, String> {
    engine.start_bridge(&app).await
}

#[tauri::command]
async fn stop_bridge(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<BridgeState, String> {
    engine.stop_bridge(&app).await
}

#[tauri::command]
fn set_paused(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    paused: bool,
) -> BridgeState {
    engine.set_paused(&app, paused)
}

#[tauri::command]
fn set_echo_only_mode(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    enabled: bool,
) -> BridgeState {
    engine.set_echo_only_mode(&app, enabled)
}

#[tauri::command]
async fn toggle_swap(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<AppConfig, String> {
    engine.toggle_swap(&app)
}

// Configuration & Profiles
#[tauri::command]
fn get_config(engine: State<'_, Arc<BridgeEngine>>) -> AppConfig {
    engine.get_config()
}

#[tauri::command]
async fn save_config(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    config: AppConfig,
) -> Result<AppConfig, String> {
    engine.save_config(&app, config)
}

#[tauri::command]
async fn set_active_profile(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    profile_id: String,
) -> Result<AppConfig, String> {
    engine.set_active_profile(&app, profile_id)
}

#[tauri::command]
async fn reset_config_defaults(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<AppConfig, String> {
    engine.reset_config_defaults(&app)
}

// BLE Discovery, Pairing & GATT
#[tauri::command]
async fn scan_ble_devices(
    engine: State<'_, Arc<BridgeEngine>>,
    timeout_secs: Option<f64>,
) -> Result<Vec<BleDeviceInfo>, String> {
    engine.scan_ble_devices(timeout_secs).await
}

#[tauri::command]
async fn connect_ble_device(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    address: String,
    device_name: Option<String>,
) -> Result<BridgeState, String> {
    engine.connect_ble_device(&app, address, device_name).await
}

#[tauri::command]
async fn disconnect_ble_device(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<BridgeState, String> {
    engine.disconnect_ble_device(&app).await
}

#[tauri::command]
async fn pair_ble_device(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    address: String,
    pin: Option<String>,
) -> Result<PairDeviceResult, String> {
    engine.pair_ble_device(&app, address, pin).await
}

#[tauri::command]
async fn dump_gatt_services(
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<Vec<GattServiceDump>, String> {
    engine.dump_gatt_services().await
}

// ROUVY Target, Win32 & Diagnostics
#[tauri::command]
async fn get_target_window_health(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<TargetWindowHealth, String> {
    Ok(engine.get_target_window_health(&app).await)
}

#[tauri::command]
async fn run_test_shift(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    delay_secs: Option<u8>,
    ignore_focus_guard: Option<bool>,
) -> Result<TestShiftResult, String> {
    engine
        .run_test_shift(&app, delay_secs, ignore_focus_guard)
        .await
}

#[tauri::command]
async fn simulate_button_event(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    channel: u8,
    press_type: PressType,
) -> Result<ShiftEventPayload, String> {
    engine
        .simulate_button_event(&app, channel, press_type)
        .await
}

#[tauri::command]
fn run_self_test(engine: State<'_, Arc<BridgeEngine>>) -> SelfTestReport {
    engine.run_self_test()
}

#[tauri::command]
fn export_diagnostic_bundle(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> DiagnosticBundle {
    engine.export_diagnostic_bundle(&app)
}

#[tauri::command]
fn open_bluetooth_settings() -> Result<(), String> {
    win32_input::open_bluetooth_settings()
}

#[tauri::command]
async fn relaunch_as_admin(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<(), String> {
    let was_running = engine.is_bridge_running().await;
    engine.flush_pending_hud_position();
    let _ = engine.stop_bridge(&app).await;

    let current_pid = std::process::id();
    if let Err(err) = win32_input::relaunch_as_admin(current_pid) {
        if was_running {
            let _ = engine.start_bridge(&app).await;
        }
        return Err(err);
    }

    if let Some(hud) = app.get_webview_window("hud") {
        let _ = hud.close();
    }
    app.exit(0);
    Ok(())
}

fn hide_main_to_tray(app: &AppHandle<Wry>, engine: &BridgeEngine) -> Result<(), String> {
    engine.clear_echo_only_mode(app);
    if let Some(window) = app.get_webview_window("main") {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn quit_app(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<(), String> {
    engine.shutdown_and_quit(&app).await;
    Ok(())
}

#[tauri::command]
async fn hide_main_window_to_tray(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
) -> Result<(), String> {
    hide_main_to_tray(&app, &engine)
}

// Mini-HUD & Key Catalog
#[tauri::command]
async fn set_hud_visible(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    visible: bool,
) -> Result<(), String> {
    engine.set_hud_visible(&app, visible)
}

#[tauri::command]
async fn set_hud_click_through(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    enabled: bool,
) -> Result<(), String> {
    engine.set_hud_click_through(&app, enabled)
}

#[tauri::command]
async fn update_hud_appearance(
    app: AppHandle<Wry>,
    engine: State<'_, Arc<BridgeEngine>>,
    scale: f64,
    opacity: f64,
) -> Result<(), String> {
    engine.update_hud_appearance(&app, scale, opacity)
}

#[tauri::command]
fn get_supported_keys() -> Vec<String> {
    win32_input::supported_keys()
}

// ---------------------------------------------------------------------------
// Release File Logging & Panic Hook
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct AppLogMakeWriter {
    file: Option<Arc<Mutex<File>>>,
}

struct AppLogWriter {
    file: Option<Arc<Mutex<File>>>,
}

impl Write for AppLogWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if let Some(ref f) = self.file {
            if let Ok(mut guard) = f.lock() {
                let _ = guard.write_all(buf);
            }
        }
        #[cfg(debug_assertions)]
        {
            let _ = io::stderr().write_all(buf);
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        if let Some(ref f) = self.file {
            if let Ok(mut guard) = f.lock() {
                let _ = guard.flush();
            }
        }
        #[cfg(debug_assertions)]
        {
            let _ = io::stderr().flush();
        }
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for AppLogMakeWriter {
    type Writer = AppLogWriter;

    fn make_writer(&'a self) -> Self::Writer {
        AppLogWriter {
            file: self.file.as_ref().map(Arc::clone),
        }
    }
}

fn init_logging_and_panic_hook() {
    let log_path = config::log_file_path();
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = config::rotate_log_if_oversized(&log_path, config::MAX_LOG_FILE_BYTES);

    let log_file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .ok()
        .map(|f| Arc::new(Mutex::new(f)));

    let make_writer = AppLogMakeWriter { file: log_file };
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_ansi(false)
        .with_writer(make_writer)
        .try_init();

    let panic_log_path = log_path.clone();
    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread_name = std::thread::current()
            .name()
            .unwrap_or("unnamed")
            .to_string();
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "<unknown>".to_string());
        let message = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "<non-string panic payload>".to_string()
        };

        if let Some(parent) = panic_log_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&panic_log_path)
        {
            let _ = writeln!(
                file,
                "[PANIC ts_ms={}] thread='{}' at {}: {}",
                engine::now_ms(),
                thread_name,
                location,
                message
            );
            let _ = file.flush();
        }
        prev_hook(info);
    }));

    tracing::info!(
        "Di2 to ROUVY starting (log file: {})",
        log_path.display()
    );
}

// ---------------------------------------------------------------------------
// Application Bootstrap
// ---------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_logging_and_panic_hook();

    let (engine, shift_rx) = BridgeEngine::new();
    let engine_setup = Arc::clone(&engine);
    let engine_window = Arc::clone(&engine);

    let start_minimized_arg = std::env::args().any(|arg| arg == "--minimized");

    tauri::Builder::default()
        .manage(engine)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_and_focus_main(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .setup(move |app| {
            let handle = app.handle().clone();
            let cfg = engine_setup.get_config();

            // Sync Windows autostart preference off the UI setup critical path
            let autostart_handle = handle.clone();
            let engine_autostart = Arc::clone(&engine_setup);
            tauri::async_runtime::spawn_blocking(move || {
                let enabled = engine_autostart.get_config().launch_at_startup;
                engine::sync_autostart(&autostart_handle, enabled);
            });

            // Configure Mini-HUD HWND with WS_EX_NOACTIVATE + saved layout/visibility
            let _ = engine_setup.apply_hud_window_settings(&handle, &cfg);

            // Apply native window theme & background before revealing main window (prevents white flash in dark mode)
            engine::apply_main_window_theme(&handle, cfg.theme);

            // Reveal main window unless launched with --minimized or user configured Start Minimized.
            if !(start_minimized_arg || cfg.start_minimized_to_tray) {
                tray::show_and_focus_main(&handle);
            }

            // Initialize System Tray icon & menu
            tray::setup_tray(&handle, Arc::clone(&engine_setup))?;

            // Start shift execution worker, ROUVY/UIPI watcher, and optional auto-connect
            engine_setup.start_background_tasks(handle, shift_rx);

            Ok(())
        })
        .on_window_event(move |window, event| match (window.label(), event) {
            ("main", WindowEvent::CloseRequested { api, .. }) => {
                // Always prevent raw window destruction while `hud` exists so we never
                // leave a headless zombie process with a broken "Open Cockpit" tray item.
                api.prevent_close();

                let app_handle = window.app_handle().clone();
                let cfg = engine_window.get_config();
                match cfg.close_behavior {
                    CloseBehavior::MinimizeToTray => {
                        if let Err(err) = hide_main_to_tray(&app_handle, &engine_window) {
                            tracing::warn!("Failed to hide main window to tray: {err}");
                        }
                    }
                    CloseBehavior::Ask => {
                        tray::show_and_focus_main(&app_handle);
                        let _ = app_handle.emit_to(
                            "main",
                            events::CONFIRM_CLOSE_BEHAVIOR,
                            ConfirmClosePayload {
                                should_prompt_outdoor_exit: engine_window
                                    .should_prompt_outdoor_exit(),
                            },
                        );
                    }
                    CloseBehavior::Quit => {
                        if engine_window.should_prompt_outdoor_exit() {
                            tray::show_and_focus_main(&app_handle);
                            let _ = app_handle.emit_to("main", events::CONFIRM_EXIT_OUTDOOR, ());
                        } else {
                            let engine_quit = Arc::clone(&engine_window);
                            tauri::async_runtime::spawn(async move {
                                engine_quit.shutdown_and_quit(&app_handle).await;
                            });
                        }
                    }
                }
            }
            ("main", WindowEvent::ThemeChanged(theme)) => {
                if engine_window.get_config().theme == ThemePreference::System {
                    if let Some(main_win) = window.app_handle().get_webview_window("main") {
                        let bg = engine::main_window_bg_color(matches!(theme, tauri::Theme::Dark));
                        if let Err(err) = main_win.set_background_color(Some(bg)) {
                            tracing::warn!(
                                "Failed to update main window background color on theme change: {err}"
                            );
                        }
                    }
                }
            }
            ("hud", WindowEvent::Moved(pos)) => {
                engine_window.save_hud_position(pos.x, pos.y);
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            get_bridge_state,
            start_bridge,
            stop_bridge,
            set_paused,
            set_echo_only_mode,
            toggle_swap,
            get_config,
            save_config,
            set_active_profile,
            reset_config_defaults,
            scan_ble_devices,
            connect_ble_device,
            disconnect_ble_device,
            pair_ble_device,
            dump_gatt_services,
            get_target_window_health,
            run_test_shift,
            simulate_button_event,
            run_self_test,
            export_diagnostic_bundle,
            open_bluetooth_settings,
            relaunch_as_admin,
            quit_app,
            hide_main_window_to_tray,
            set_hud_visible,
            set_hud_click_through,
            update_hud_appearance,
            get_supported_keys,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Di2 to ROUVY application");
}
