//! System tray icon & dynamic menu builder (`TrayIconBuilder`) for Di2 to ROUVY.
//!
//! Uses embedded PNG icons (`tray-connected.png`, `tray-warning.png`, `tray-error.png`)
//! so icons always load cleanly in both dev and installed NSIS release builds.

use std::sync::{Arc, Mutex};

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::config::active_profile;
use crate::engine::BridgeEngine;
use crate::ipc_types::{events, AppConfig, BridgeState, BridgeStatus};

pub const TRAY_ID: &str = "di2-rouvy-tray";

const ICON_CONNECTED_PNG: &[u8] = include_bytes!("../icons/tray-connected.png");
const ICON_WARNING_PNG: &[u8] = include_bytes!("../icons/tray-warning.png");
const ICON_ERROR_PNG: &[u8] = include_bytes!("../icons/tray-error.png");

const MENU_STATUS: &str = "tray_status";
const MENU_OPEN_COCKPIT: &str = "tray_open_cockpit";
const MENU_RECONNECT: &str = "tray_reconnect";
const MENU_SHOW_HUD: &str = "tray_show_hud";
const MENU_HUD_CLICK_THROUGH: &str = "tray_hud_click_through";
const MENU_PAUSE: &str = "tray_pause";
const MENU_SWAP: &str = "tray_swap";
const MENU_TEST_SHIFT: &str = "tray_test_shift";
const MENU_QUIT: &str = "tray_quit";
const MENU_PROFILE_PREFIX: &str = "tray_profile::";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayIconKind {
    Connected,
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TraySnapshot {
    icon: TrayIconKind,
    header: String,
    can_reconnect: bool,
    hud_enabled: bool,
    hud_click_through: bool,
    paused: bool,
    swap: bool,
    active_profile_id: String,
    profiles: Vec<(String, String)>,
}

static LAST_TRAY_SNAPSHOT: Mutex<Option<TraySnapshot>> = Mutex::new(None);

fn select_tray_icon_kind(state: &BridgeState) -> TrayIconKind {
    if state.status == BridgeStatus::Error || state.target_health.uipi_mismatch {
        TrayIconKind::Error
    } else if state.status == BridgeStatus::Connected && !state.paused && !state.echo_only_mode {
        TrayIconKind::Connected
    } else {
        TrayIconKind::Warning
    }
}

fn tray_icon_bytes(kind: TrayIconKind) -> &'static [u8] {
    match kind {
        TrayIconKind::Connected => ICON_CONNECTED_PNG,
        TrayIconKind::Warning => ICON_WARNING_PNG,
        TrayIconKind::Error => ICON_ERROR_PNG,
    }
}

fn format_status_header(state: &BridgeState) -> String {
    if state.target_health.uipi_mismatch {
        return "Di2 to ROUVY — UIPI Admin Mismatch".to_string();
    }
    if state.echo_only_mode {
        return "Di2 to ROUVY — Listen & Test Mode (Shifts Suppressed)".to_string();
    }
    if state.paused {
        return "Di2 to ROUVY — Shifting Paused".to_string();
    }
    match state.status {
        BridgeStatus::Connected => {
            let dev = state
                .connection
                .device_name
                .as_deref()
                .unwrap_or("Shimano Di2");
            format!("Di2 to ROUVY — Connected ({dev})")
        }
        BridgeStatus::Scanning => "Di2 to ROUVY — Scanning BLE...".to_string(),
        BridgeStatus::Connecting => "Di2 to ROUVY — Connecting...".to_string(),
        BridgeStatus::Reconnecting => "Di2 to ROUVY — Reconnecting...".to_string(),
        BridgeStatus::Paused => "Di2 to ROUVY — Shifting Paused".to_string(),
        BridgeStatus::Error => "Di2 to ROUVY — Connection Error".to_string(),
        BridgeStatus::Idle => "Di2 to ROUVY — Idle".to_string(),
    }
}

fn snapshot_for(state: &BridgeState, config: &AppConfig) -> TraySnapshot {
    let profile = active_profile(config);
    TraySnapshot {
        icon: select_tray_icon_kind(state),
        header: format_status_header(state),
        can_reconnect: matches!(state.status, BridgeStatus::Idle | BridgeStatus::Error),
        hud_enabled: config.hud_enabled,
        hud_click_through: config.hud_click_through,
        paused: state.paused,
        swap: profile.swap,
        active_profile_id: config.active_profile_id.clone(),
        profiles: config
            .profiles
            .iter()
            .map(|p| (p.id.clone(), p.name.clone()))
            .collect(),
    }
}

fn build_tray_menu(
    app: &AppHandle<Wry>,
    state: &BridgeState,
    config: &AppConfig,
) -> tauri::Result<Menu<Wry>> {
    let profile = active_profile(config);

    let status_item = MenuItem::with_id(
        app,
        MENU_STATUS,
        format_status_header(state),
        false,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;

    let open_cockpit = MenuItem::with_id(
        app,
        MENU_OPEN_COCKPIT,
        "Open Cockpit",
        true,
        None::<&str>,
    )?;
    let can_reconnect = matches!(state.status, BridgeStatus::Idle | BridgeStatus::Error);
    let reconnect_item = MenuItem::with_id(
        app,
        MENU_RECONNECT,
        "Reconnect Di2",
        true,
        None::<&str>,
    )?;
    let show_hud = CheckMenuItem::with_id(
        app,
        MENU_SHOW_HUD,
        "Show Mini-HUD",
        true,
        config.hud_enabled,
        None::<&str>,
    )?;
    let lock_hud = CheckMenuItem::with_id(
        app,
        MENU_HUD_CLICK_THROUGH,
        "Lock Mini-HUD Click-Through",
        true,
        config.hud_click_through,
        None::<&str>,
    )?;

    let sep2 = PredefinedMenuItem::separator(app)?;

    let pause_item = CheckMenuItem::with_id(
        app,
        MENU_PAUSE,
        "Pause Shifting",
        true,
        state.paused,
        None::<&str>,
    )?;
    let swap_item = CheckMenuItem::with_id(
        app,
        MENU_SWAP,
        "Swap Shift Directions (L/R)",
        true,
        profile.swap,
        None::<&str>,
    )?;

    let mut profiles_builder = SubmenuBuilder::new(app, "Profiles");
    for p in &config.profiles {
        let item_id = format!("{MENU_PROFILE_PREFIX}{}", p.id);
        let checked = p.id == config.active_profile_id;
        let p_item = CheckMenuItem::with_id(app, item_id, &p.name, true, checked, None::<&str>)?;
        profiles_builder = profiles_builder.item(&p_item);
    }
    let profiles_submenu = profiles_builder.build()?;

    let sep3 = PredefinedMenuItem::separator(app)?;

    let test_shift = MenuItem::with_id(
        app,
        MENU_TEST_SHIFT,
        "Test Shift Keys (3s)",
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Quit", true, None::<&str>)?;

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = vec![&status_item, &sep1, &open_cockpit];
    if can_reconnect {
        items.push(&reconnect_item);
    }
    items.extend_from_slice(&[
        &show_hud,
        &lock_hud,
        &sep2,
        &pause_item,
        &swap_item,
        &profiles_submenu,
        &sep3,
        &test_shift,
        &quit_item,
    ]);

    Menu::with_items(app, &items)
}

pub fn show_and_focus_main(app: &AppHandle<Wry>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Initialize the system tray icon, click handler, and menu event handler.
pub fn setup_tray(app: &AppHandle<Wry>, engine: Arc<BridgeEngine>) -> tauri::Result<()> {
    let state = engine.get_bridge_state();
    let config = engine.get_config();
    let snap = snapshot_for(&state, &config);
    let menu = build_tray_menu(app, &state, &config)?;
    let icon = Image::from_bytes(tray_icon_bytes(snap.icon))?;

    if let Ok(mut guard) = LAST_TRAY_SNAPSHOT.lock() {
        *guard = Some(snap);
    }

    let engine_menu = Arc::clone(&engine);
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(format_status_header(&state))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_and_focus_main(tray.app_handle());
            }
        })
        .on_menu_event(move |app_handle, event| {
            let id = event.id().as_ref().to_string();
            let engine_ref = Arc::clone(&engine_menu);
            let app_clone = app_handle.clone();

            match id.as_str() {
                MENU_OPEN_COCKPIT => {
                    show_and_focus_main(&app_clone);
                }
                MENU_RECONNECT => {
                    tauri::async_runtime::spawn(async move {
                        let _ = engine_ref.start_bridge(&app_clone).await;
                    });
                }
                MENU_SHOW_HUD => {
                    tauri::async_runtime::spawn(async move {
                        let next = !engine_ref.get_config().hud_enabled;
                        let _ = engine_ref.set_hud_visible(&app_clone, next);
                    });
                }
                MENU_HUD_CLICK_THROUGH => {
                    tauri::async_runtime::spawn(async move {
                        let next = !engine_ref.get_config().hud_click_through;
                        let _ = engine_ref.set_hud_click_through(&app_clone, next);
                    });
                }
                MENU_PAUSE => {
                    let next = !engine_ref.get_bridge_state().paused;
                    let _ = engine_ref.set_paused(&app_clone, next);
                }
                MENU_SWAP => {
                    tauri::async_runtime::spawn(async move {
                        let _ = engine_ref.toggle_swap(&app_clone);
                    });
                }
                MENU_TEST_SHIFT => {
                    tauri::async_runtime::spawn(async move {
                        let _ = engine_ref
                            .run_test_shift(&app_clone, Some(3), Some(true))
                            .await;
                    });
                }
                MENU_QUIT => {
                    if engine_ref.should_prompt_outdoor_exit() {
                        show_and_focus_main(&app_clone);
                        let _ = app_clone.emit_to("main", events::CONFIRM_EXIT_OUTDOOR, ());
                    } else {
                        tauri::async_runtime::spawn(async move {
                            engine_ref.shutdown_and_quit(&app_clone).await;
                        });
                    }
                }
                other if other.starts_with(MENU_PROFILE_PREFIX) => {
                    let profile_id = other.trim_start_matches(MENU_PROFILE_PREFIX).to_string();
                    tauri::async_runtime::spawn(async move {
                        let _ = engine_ref.set_active_profile(&app_clone, profile_id);
                    });
                }
                _ => {}
            }
        })
        .build(app)?;

    Ok(())
}

/// Update the system tray icon, tooltip, and menu checkmarks only when tray-visible
/// state actually changed (avoids rebuilding the Win32 menu on every gear shift).
pub fn refresh_tray(app: &AppHandle<Wry>, state: &BridgeState, config: &AppConfig) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let next_snap = snapshot_for(state, config);
    let prev_snap = {
        let mut guard = LAST_TRAY_SNAPSHOT
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if guard.as_ref() == Some(&next_snap) {
            return;
        }
        guard.replace(next_snap.clone())
    };

    if prev_snap.as_ref().map(|p| p.icon) != Some(next_snap.icon) {
        if let Ok(icon) = Image::from_bytes(tray_icon_bytes(next_snap.icon)) {
            let _ = tray.set_icon(Some(icon));
        }
    }
    if prev_snap.as_ref().map(|p| p.header.as_str()) != Some(next_snap.header.as_str()) {
        let _ = tray.set_tooltip(Some(next_snap.header.clone()));
    }
    if let Ok(menu) = build_tray_menu(app, state, config) {
        let _ = tray.set_menu(Some(menu));
    }
}
