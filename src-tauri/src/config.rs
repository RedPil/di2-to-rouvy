//! Persistent JSON configuration management at `%LOCALAPPDATA%\Di2Control\config.json`.
//!
//! Features:
//! - Atomic writes (write temp file + flush + rename)
//! - Schema version tracking & safe migration/sanitization
//! - Built-in ROUVY profile preservation (`hood-buttons`, `main-paddles-indoor`)
//! - Strict validation of all mapped keys against `win32_input::resolve_key`

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use directories::{BaseDirs, ProjectDirs};

use crate::ipc_types::{
    default_hood_buttons_profile, default_main_paddles_indoor_profile, AppConfig, GestureAction,
    HandlebarPosition, ShiftProfile, DEFAULT_TARGET_PROCESS,
};
use crate::win32_input;

pub const CURRENT_CONFIG_VERSION: u32 = 1;
pub const MAX_LOG_FILE_BYTES: u64 = 2 * 1024 * 1024;

static CONFIG_WRITE_LOCK: Mutex<()> = Mutex::new(());
static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

/// Resolve the base local application data directory (`%LOCALAPPDATA%\Di2Control` on Windows).
pub fn app_data_dir() -> PathBuf {
    if let Some(base) = BaseDirs::new() {
        return base.data_local_dir().join("Di2Control");
    }
    if let Some(proj) = ProjectDirs::from("com", "Di2Control", "Di2Control") {
        return proj.config_local_dir().to_path_buf();
    }
    PathBuf::from("Di2Control")
}

/// Resolve the persistent configuration file path (`%LOCALAPPDATA%\Di2Control\config.json` on Windows).
pub fn config_file_path() -> PathBuf {
    app_data_dir().join("config.json")
}

/// Resolve the persistent log file path (`%LOCALAPPDATA%\Di2Control\logs\di2-to-rouvy.log` on Windows).
pub fn log_file_path() -> PathBuf {
    app_data_dir().join("logs").join("di2-to-rouvy.log")
}

/// Rotate `log_path` to `<log_path>.1` if it exists and exceeds `max_bytes`.
/// Returns `Ok(true)` if rotated, `Ok(false)` if missing or within size bounds.
pub fn rotate_log_if_oversized(log_path: &Path, max_bytes: u64) -> std::io::Result<bool> {
    let meta = match fs::metadata(log_path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if meta.len() <= max_bytes {
        return Ok(false);
    }

    let mut rotated_os = log_path.as_os_str().to_os_string();
    rotated_os.push(".1");
    let rotated = PathBuf::from(rotated_os);
    let _ = fs::remove_file(&rotated);
    fs::rename(log_path, &rotated)?;
    Ok(true)
}

/// Validate every profile, channel number, step count, and mapped keyboard key.
pub fn validate_config(config: &AppConfig) -> Result<(), String> {
    if config.profiles.is_empty() {
        return Err("Configuration must contain at least one shifting profile.".to_string());
    }

    if !config
        .profiles
        .iter()
        .any(|p| p.id == config.active_profile_id)
    {
        return Err(format!(
            "Active profile '{}' does not exist in configured profiles.",
            config.active_profile_id
        ));
    }

    if !(1.0..=60.0).contains(&config.scan_timeout_secs) || !config.scan_timeout_secs.is_finite() {
        return Err("BLE scan timeout must be between 1 and 60 seconds.".to_string());
    }

    if config.idle_disconnect_mins > 120 {
        return Err(
            "Idle auto-disconnect must be 0 (off) or between 1 and 120 minutes.".to_string(),
        );
    }

    if config.hold_ms < 5 || config.hold_ms > 500 {
        return Err("Key hold duration must be between 5ms and 500ms.".to_string());
    }

    if config.gap_ms < 5 || config.gap_ms > 500 {
        return Err("Multi-shift key gap must be between 5ms and 500ms.".to_string());
    }

    if !(0.5..=2.5).contains(&config.hud_scale) || !config.hud_scale.is_finite() {
        return Err("HUD scale must be between 0.5 and 2.5.".to_string());
    }

    if !(0.2..=1.0).contains(&config.hud_opacity) || !config.hud_opacity.is_finite() {
        return Err("HUD opacity must be between 0.2 and 1.0.".to_string());
    }

    if config.target_process_name.trim().is_empty() {
        return Err("Target process name cannot be empty.".to_string());
    }

    for profile in &config.profiles {
        validate_profile(profile)?;
    }

    Ok(())
}

fn validate_profile(profile: &ShiftProfile) -> Result<(), String> {
    if profile.id.trim().is_empty() {
        return Err("Profile id cannot be empty.".to_string());
    }
    if profile.name.trim().is_empty() {
        return Err(format!("Profile '{}' name cannot be empty.", profile.id));
    }

    win32_input::resolve_key(&profile.shift_down_key).map_err(|e| {
        format!(
            "Profile '{}' has invalid shiftDownKey '{}': {}",
            profile.name, profile.shift_down_key, e
        )
    })?;
    win32_input::resolve_key(&profile.shift_up_key).map_err(|e| {
        format!(
            "Profile '{}' has invalid shiftUpKey '{}': {}",
            profile.name, profile.shift_up_key, e
        )
    })?;

    for ch in &profile.channels {
        if !(1..=4).contains(&ch.channel) {
            return Err(format!(
                "Profile '{}' contains invalid D-Fly channel {} (expected 1..=4).",
                profile.name, ch.channel
            ));
        }
        validate_gesture(&profile.name, ch.channel, "short", &ch.short)?;
        validate_gesture(&profile.name, ch.channel, "double", &ch.double)?;
        validate_gesture(&profile.name, ch.channel, "long", &ch.long)?;
    }

    Ok(())
}

fn validate_gesture(
    profile_name: &str,
    channel: u8,
    gesture_name: &str,
    action: &GestureAction,
) -> Result<(), String> {
    match action {
        GestureAction::None => Ok(()),
        GestureAction::ShiftDown { steps } | GestureAction::ShiftUp { steps } => {
            if *steps == 0 || *steps > 10 {
                Err(format!(
                    "Profile '{profile_name}' CH{channel} {gesture_name} steps must be between 1 and 10."
                ))
            } else {
                Ok(())
            }
        }
        GestureAction::Key { key, count } => {
            if *count == 0 || *count > 10 {
                return Err(format!(
                    "Profile '{profile_name}' CH{channel} {gesture_name} repeat count must be between 1 and 10."
                ));
            }
            win32_input::resolve_key(key).map_err(|e| {
                format!(
                    "Profile '{profile_name}' CH{channel} {gesture_name} has invalid key '{key}': {e}"
                )
            })?;
            Ok(())
        }
    }
}

/// Sanitize and normalize a loaded configuration so built-in profiles and bounds remain valid.
pub fn sanitize_config(mut config: AppConfig) -> AppConfig {
    config.config_version = CURRENT_CONFIG_VERSION;

    if !config.profiles.iter().any(|p| p.id == "hood-buttons") {
        config.profiles.insert(0, default_hood_buttons_profile());
    }
    if !config
        .profiles
        .iter()
        .any(|p| p.id == "main-paddles-indoor")
    {
        config.profiles.push(default_main_paddles_indoor_profile());
    }

    if !config
        .profiles
        .iter()
        .any(|p| p.id == config.active_profile_id)
    {
        config.active_profile_id = "hood-buttons".to_string();
    }

    if !config.scan_timeout_secs.is_finite() {
        config.scan_timeout_secs = 8.0;
    } else {
        config.scan_timeout_secs = config.scan_timeout_secs.clamp(2.0, 30.0);
    }

    config.idle_disconnect_mins = config.idle_disconnect_mins.min(120);

    config.hold_ms = config.hold_ms.clamp(15, 150);
    config.gap_ms = config.gap_ms.clamp(15, 150);

    if !config.hud_scale.is_finite() {
        config.hud_scale = 1.0;
    } else {
        config.hud_scale = config.hud_scale.clamp(0.7, 1.8);
    }

    if !config.hud_opacity.is_finite() {
        config.hud_opacity = 0.92;
    } else {
        config.hud_opacity = config.hud_opacity.clamp(0.35, 1.0);
    }

    if config.target_process_name.trim().is_empty() {
        config.target_process_name = DEFAULT_TARGET_PROCESS.to_string();
    }

    // Normalize blank optional strings to None
    if config
        .pinned_address
        .as_deref()
        .map(str::trim)
        .is_some_and(str::is_empty)
    {
        config.pinned_address = None;
    }
    if config
        .pinned_device_name
        .as_deref()
        .map(str::trim)
        .is_some_and(str::is_empty)
    {
        config.pinned_device_name = None;
    }
    if config
        .name_filter
        .as_deref()
        .map(str::trim)
        .is_some_and(str::is_empty)
    {
        config.name_filter = None;
    }

    // Normalize per-channel multi-position lists: strip `Aux`, deduplicate,
    // and guarantee each physical button belongs to at most one channel.
    for profile in &mut config.profiles {
        let mut claimed: HashSet<HandlebarPosition> = HashSet::new();
        for ch in &mut profile.channels {
            let raw_positions = std::mem::take(&mut ch.positions);
            ch.positions = raw_positions
                .into_iter()
                .filter(|p| *p != HandlebarPosition::Aux && claimed.insert(*p))
                .collect();
        }
    }

    config
}

/// Load configuration from disk, returning defaults if missing or unreadable.
pub fn load_config() -> AppConfig {
    let path = config_file_path();
    load_config_from_path(&path)
}

fn backup_corrupt_config(path: &Path) {
    let backup_path = path.with_extension("json.corrupt.bak");
    if let Err(err) = fs::copy(path, &backup_path) {
        tracing::warn!(
            "Failed to back up corrupt config {} to {}: {}",
            path.display(),
            backup_path.display(),
            err
        );
    } else {
        tracing::warn!(
            "Backed up corrupt config to {} before falling back to defaults.",
            backup_path.display()
        );
    }
}

pub fn load_config_from_path(path: &Path) -> AppConfig {
    match fs::read_to_string(path) {
        Ok(contents) => match serde_json::from_str::<AppConfig>(&contents) {
            Ok(parsed) => {
                let sanitized = sanitize_config(parsed);
                if let Err(err) = validate_config(&sanitized) {
                    tracing::warn!(
                        "Loaded config at {} failed validation ({}); falling back to defaults.",
                        path.display(),
                        err
                    );
                    backup_corrupt_config(path);
                    AppConfig::default()
                } else {
                    sanitized
                }
            }
            Err(err) => {
                tracing::warn!(
                    "Failed to parse config at {} ({}); falling back to defaults.",
                    path.display(),
                    err
                );
                backup_corrupt_config(path);
                AppConfig::default()
            }
        },
        Err(err) => {
            if err.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!("Could not read config at {}: {}", path.display(), err);
            }
            AppConfig::default()
        }
    }
}

/// Validate and atomically save configuration to the default `%LOCALAPPDATA%\Di2Control\config.json` path.
pub fn save_config(config: &AppConfig) -> Result<(), String> {
    let path = config_file_path();
    save_config_to_path(&path, config)
}

fn is_retryable_fs_error(err: &std::io::Error) -> bool {
    if err.kind() == std::io::ErrorKind::PermissionDenied {
        return true;
    }
    // Windows ERROR_ACCESS_DENIED (5) and ERROR_SHARING_VIOLATION (32) from AV/Defender scans
    matches!(err.raw_os_error(), Some(5 | 32))
}

/// Validate and atomically write configuration to `path` (serialized mutex + unique temp file + sync + AV-safe rename retry).
pub fn save_config_to_path(path: &Path, config: &AppConfig) -> Result<(), String> {
    validate_config(config)?;

    let _write_guard = CONFIG_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config directory {}: {e}", parent.display()))?;
    }

    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize configuration: {e}"))?;

    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!("config.{}.{}.tmp", std::process::id(), seq);
    let tmp_path = match path.parent() {
        Some(parent) => parent.join(tmp_name),
        None => PathBuf::from(tmp_name),
    };

    {
        let mut file = File::create(&tmp_path).map_err(|e| {
            format!(
                "Failed to create temporary config file {}: {e}",
                tmp_path.display()
            )
        })?;
        file.write_all(json.as_bytes()).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!(
                "Failed to write temporary config file {}: {e}",
                tmp_path.display()
            )
        })?;
        file.sync_all().map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            format!(
                "Failed to flush temporary config file {}: {e}",
                tmp_path.display()
            )
        })?;
    }

    let mut last_err = None;
    for attempt in 0..6 {
        match fs::rename(&tmp_path, path) {
            Ok(()) => return Ok(()),
            Err(err) if is_retryable_fs_error(&err) && attempt < 5 => {
                last_err = Some(err);
                std::thread::sleep(Duration::from_millis(20 * (attempt as u64 + 1)));
            }
            Err(err) => {
                last_err = Some(err);
                break;
            }
        }
    }

    let _ = fs::remove_file(&tmp_path);
    let err = last_err
        .map(|e| e.to_string())
        .unwrap_or_else(|| "unknown error".to_string());
    Err(format!(
        "Failed to atomically replace config file {}: {err}",
        path.display()
    ))
}

/// Helper to look up the active profile in an `AppConfig`.
pub fn active_profile(config: &AppConfig) -> &ShiftProfile {
    config
        .profiles
        .iter()
        .find(|p| p.id == config.active_profile_id)
        .unwrap_or(&config.profiles[0])
}

/// Mutable lookup for the active profile in an `AppConfig`.
pub fn active_profile_mut(config: &mut AppConfig) -> &mut ShiftProfile {
    let idx = config
        .profiles
        .iter()
        .position(|p| p.id == config.active_profile_id)
        .unwrap_or(0);
    &mut config.profiles[idx]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_default_config_validates_cleanly() {
        let cfg = AppConfig::default();
        assert!(validate_config(&cfg).is_ok());
        assert!(cfg.rouvy_focus_guard);
        assert_eq!(cfg.target_process_name, "ROUVY.exe");
        assert_eq!(cfg.profiles.len(), 2);
    }

    #[test]
    fn test_validation_rejects_invalid_keys() {
        let mut cfg = AppConfig::default();
        cfg.profiles[0].shift_down_key = "not_a_real_key".to_string();
        assert!(validate_config(&cfg).is_err());

        let mut cfg2 = AppConfig::default();
        cfg2.profiles[0].channels[2].long = GestureAction::Key {
            key: "invalid_key_xyz".to_string(),
            count: 1,
        };
        assert!(validate_config(&cfg2).is_err());
    }

    #[test]
    fn test_atomic_save_and_reload_roundtrip() {
        let temp_dir = std::env::temp_dir().join(format!(
            "di2_control_cfg_test_{}",
            std::process::id()
        ));
        let path = temp_dir.join("config.json");

        let mut cfg = AppConfig {
            onboarding_completed: true,
            pinned_address: Some("AA:BB:CC:DD:EE:FF".to_string()),
            ..AppConfig::default()
        };
        cfg.profiles[0].swap = true;

        save_config_to_path(&path, &cfg).expect("initial save should succeed");
        let loaded = load_config_from_path(&path);
        assert_eq!(loaded, cfg);

        // Overwrite atomically
        cfg.hold_ms = 55;
        save_config_to_path(&path, &cfg).expect("atomic overwrite should succeed");
        let reloaded = load_config_from_path(&path);
        assert_eq!(reloaded.hold_ms, 55);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_sanitize_restores_missing_builtin_profiles() {
        let mut cfg = AppConfig::default();
        cfg.profiles.clear();
        cfg.active_profile_id = "nonexistent".to_string();
        let sanitized = sanitize_config(cfg);
        assert_eq!(sanitized.active_profile_id, "hood-buttons");
        assert!(sanitized.profiles.iter().any(|p| p.id == "hood-buttons"));
        assert!(sanitized
            .profiles
            .iter()
            .any(|p| p.id == "main-paddles-indoor"));
    }

    #[test]
    fn test_handlebar_position_legacy_alias_and_two_paddle_roundtrip() {
        use crate::ipc_types::HandlebarPosition;
        let legacy_left: HandlebarPosition =
            serde_json::from_str("\"leftPaddle\"").expect("legacy leftPaddle should deserialize");
        let legacy_right: HandlebarPosition =
            serde_json::from_str("\"rightPaddle\"").expect("legacy rightPaddle should deserialize");
        assert_eq!(legacy_left, HandlebarPosition::LeftPaddleX);
        assert_eq!(legacy_right, HandlebarPosition::RightPaddleX);

        for pos in [
            HandlebarPosition::LeftPaddleX,
            HandlebarPosition::LeftPaddleY,
            HandlebarPosition::RightPaddleX,
            HandlebarPosition::RightPaddleY,
        ] {
            let serialized = serde_json::to_string(&pos).expect("serialize position");
            let roundtrip: HandlebarPosition =
                serde_json::from_str(&serialized).expect("deserialize position");
            assert_eq!(roundtrip, pos);
        }
    }

    #[test]
    fn test_theme_preference_serialization_and_default() {
        use crate::ipc_types::ThemePreference;

        assert_eq!(ThemePreference::default(), ThemePreference::System);
        assert_eq!(AppConfig::default().theme, ThemePreference::System);

        for (variant, expected) in [
            (ThemePreference::System, "\"system\""),
            (ThemePreference::Light, "\"light\""),
            (ThemePreference::Dark, "\"dark\""),
        ] {
            let json = serde_json::to_string(&variant).expect("serialize theme");
            assert_eq!(json, expected);
            let parsed: ThemePreference = serde_json::from_str(&json).expect("deserialize theme");
            assert_eq!(parsed, variant);
        }
    }

    #[test]
    fn test_legacy_config_with_removed_audio_click_enabled_loads_cleanly() {
        use crate::ipc_types::ThemePreference;

        // Serialize current default config, inject legacy audioClickEnabled, and remove theme
        let mut val = serde_json::to_value(AppConfig::default()).expect("to_value");
        let obj = val.as_object_mut().expect("config object");
        obj.insert("audioClickEnabled".to_string(), serde_json::Value::Bool(true));
        obj.remove("theme");

        let legacy_json = serde_json::to_string_pretty(&val).expect("serialize legacy json");
        let parsed: AppConfig =
            serde_json::from_str(&legacy_json).expect("legacy config should deserialize cleanly");
        assert_eq!(parsed.theme, ThemePreference::System);
        assert!(validate_config(&parsed).is_ok());

        // Serialized output must NOT include removed audioClickEnabled
        let out_json = serde_json::to_string(&parsed).expect("serialize cleaned config");
        assert!(!out_json.contains("audioClickEnabled"));
        assert!(out_json.contains("\"theme\":\"system\""));
    }

    #[test]
    fn test_bridge_state_echo_only_mode_default_and_serialization() {
        use crate::ipc_types::BridgeState;

        let default_state = BridgeState::default();
        assert!(!default_state.echo_only_mode);

        let json = serde_json::to_string(&default_state).expect("serialize bridge state");
        assert!(json.contains("\"echoOnlyMode\":false"));

        let mut active = default_state;
        active.echo_only_mode = true;
        let json_active = serde_json::to_string(&active).expect("serialize active echo mode");
        assert!(json_active.contains("\"echoOnlyMode\":true"));
        let roundtrip: BridgeState =
            serde_json::from_str(&json_active).expect("deserialize bridge state");
        assert!(roundtrip.echo_only_mode);
    }

    #[test]
    fn test_concurrent_config_saves_are_serialized() {
        let temp_dir = std::env::temp_dir().join(format!(
            "di2_control_cfg_concurrent_test_{}",
            std::process::id()
        ));
        let path = temp_dir.join("config.json");

        let handles: Vec<_> = (0..8)
            .map(|i| {
                let p = path.clone();
                std::thread::spawn(move || {
                    let cfg = AppConfig {
                        hold_ms: 20 + i * 5,
                        ..AppConfig::default()
                    };
                    save_config_to_path(&p, &cfg).expect("concurrent save should succeed");
                })
            })
            .collect();

        for h in handles {
            h.join().expect("thread join");
        }

        let loaded = load_config_from_path(&path);
        assert!(validate_config(&loaded).is_ok());
        assert!((20..=55).contains(&loaded.hold_ms));

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_log_rotation_renames_oversized_file_and_skips_small_file() {
        let temp_dir = std::env::temp_dir().join(format!(
            "di2_control_log_rot_test_{}",
            std::process::id()
        ));
        let _ = fs::create_dir_all(&temp_dir);
        let log_path = temp_dir.join("di2-to-rouvy.log");
        let rotated_path = temp_dir.join("di2-to-rouvy.log.1");
        let _ = fs::remove_file(&log_path);
        let _ = fs::remove_file(&rotated_path);

        // Missing file -> not rotated
        assert!(!rotate_log_if_oversized(&log_path, 64).expect("missing file ok"));

        // Small file -> stays in place
        fs::write(&log_path, "small log").expect("write small log");
        assert!(!rotate_log_if_oversized(&log_path, 64).expect("small file ok"));
        assert!(log_path.exists());
        assert!(!rotated_path.exists());

        // Oversized file -> rotated to .log.1
        fs::write(&log_path, vec![b'x'; 128]).expect("write oversized log");
        assert!(rotate_log_if_oversized(&log_path, 64).expect("oversized file rotates"));
        assert!(!log_path.exists());
        assert!(rotated_path.exists());
        assert_eq!(fs::metadata(&rotated_path).expect("rotated meta").len(), 128);

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_channel_multi_position_roundtrip_and_dedup() {
        // Multi-position channel survives roundtrip + sanitize_config
        let mut multi_cfg = AppConfig::default();
        multi_cfg.profiles[0].channels[0].positions = vec![
            HandlebarPosition::LeftHood,
            HandlebarPosition::RightPaddleY,
            HandlebarPosition::LeftHood,
            HandlebarPosition::Aux,
        ];
        // Duplicate claim on LeftHood by CH2 should be stripped, leaving CH2 with RightHood
        multi_cfg.profiles[0].channels[1].positions = vec![
            HandlebarPosition::LeftHood,
            HandlebarPosition::RightHood,
        ];
        // Unassigned channel stays empty
        multi_cfg.profiles[0].channels[2].positions = vec![];

        let roundtrip_json = serde_json::to_string(&multi_cfg).expect("serialize multi");
        let mut roundtrip: AppConfig =
            serde_json::from_str(&roundtrip_json).expect("deserialize multi");
        roundtrip = sanitize_config(roundtrip);

        assert_eq!(
            roundtrip.profiles[0].channels[0].positions,
            vec![
                HandlebarPosition::LeftHood,
                HandlebarPosition::RightPaddleY,
            ]
        );
        assert_eq!(
            roundtrip.profiles[0].channels[1].positions,
            vec![HandlebarPosition::RightHood]
        );
        assert!(roundtrip.profiles[0].channels[2].positions.is_empty());
    }

    #[test]
    fn test_profile_uses_main_paddles_detects_assigned_paddles() {
        let mut hood_prof = default_hood_buttons_profile();
        assert!(!hood_prof.is_indoor_paddle_mode);
        assert!(!hood_prof.uses_main_paddles());

        // Linking any main paddle (even on a non-indoor profile) triggers main-paddle detection
        hood_prof.channels[0]
            .positions
            .push(HandlebarPosition::RightPaddleY);
        assert!(hood_prof.uses_main_paddles());

        // `is_indoor_paddle_mode == true` also keeps detection enabled even with cleared paddles
        let mut indoor_prof = default_main_paddles_indoor_profile();
        assert!(indoor_prof.uses_main_paddles());
        for ch in &mut indoor_prof.channels {
            ch.positions.clear();
        }
        assert!(indoor_prof.uses_main_paddles());
    }

    #[test]
    fn test_idle_disconnect_mins_default_validation_and_clamp() {
        // Missing idleDisconnectMins in legacy config JSON defaults to 10
        let mut val = serde_json::to_value(AppConfig::default()).expect("serialize default");
        val.as_object_mut()
            .expect("json object")
            .remove("idleDisconnectMins");
        let parsed: AppConfig =
            serde_json::from_value(val).expect("deserialize legacy config without idleDisconnectMins");
        assert_eq!(parsed.idle_disconnect_mins, 10);
        assert!(validate_config(&parsed).is_ok());

        // 0 (off) validates cleanly
        let off_cfg = AppConfig {
            idle_disconnect_mins: 0,
            ..AppConfig::default()
        };
        assert!(validate_config(&off_cfg).is_ok());

        // > 120 fails validation and clamps to 120 in sanitize_config
        let over_cfg = AppConfig {
            idle_disconnect_mins: 180,
            ..AppConfig::default()
        };
        assert!(validate_config(&over_cfg).is_err());
        let sanitized = sanitize_config(over_cfg);
        assert_eq!(sanitized.idle_disconnect_mins, 120);
        assert!(validate_config(&sanitized).is_ok());
    }

    #[test]
    fn test_close_behavior_default_and_serialization() {
        use crate::ipc_types::CloseBehavior;

        assert_eq!(AppConfig::default().close_behavior, CloseBehavior::Ask);

        for (variant, expected) in [
            (CloseBehavior::Ask, "\"ask\""),
            (CloseBehavior::MinimizeToTray, "\"minimizeToTray\""),
            (CloseBehavior::Quit, "\"quit\""),
        ] {
            let json = serde_json::to_string(&variant).expect("serialize CloseBehavior");
            assert_eq!(json, expected);
            let parsed: CloseBehavior =
                serde_json::from_str(&json).expect("deserialize CloseBehavior");
            assert_eq!(parsed, variant);
        }

        // Missing closeBehavior defaults to Ask
        let mut val = serde_json::to_value(AppConfig::default()).expect("to_value");
        val.as_object_mut()
            .expect("config object")
            .remove("closeBehavior");
        let parsed: AppConfig =
            serde_json::from_value(val).expect("deserialize config without closeBehavior");
        assert_eq!(parsed.close_behavior, CloseBehavior::Ask);
    }

    #[test]
    fn test_legacy_config_with_minimize_to_tray_on_close_loads_cleanly() {
        use crate::ipc_types::CloseBehavior;

        let mut val = serde_json::to_value(AppConfig::default()).expect("to_value");
        let obj = val.as_object_mut().expect("config object");
        obj.insert(
            "minimizeToTrayOnClose".to_string(),
            serde_json::Value::Bool(true),
        );
        obj.remove("closeBehavior");

        let legacy_json = serde_json::to_string_pretty(&val).expect("serialize legacy json");
        let parsed: AppConfig =
            serde_json::from_str(&legacy_json).expect("legacy config should deserialize cleanly");
        assert_eq!(parsed.close_behavior, CloseBehavior::Ask);
        assert!(validate_config(&parsed).is_ok());

        let out_json = serde_json::to_string(&parsed).expect("serialize cleaned config");
        assert!(!out_json.contains("minimizeToTrayOnClose"));
        assert!(out_json.contains("\"closeBehavior\":\"ask\""));
    }
}
