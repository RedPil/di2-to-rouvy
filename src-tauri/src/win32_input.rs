//! Hardened Win32 keyboard injection (`SendInput`), foreground process & UIPI elevation
//! inspector, Bluetooth settings / admin relaunch helpers, and HUD `WS_EX_NOACTIVATE` styling.
//!
//! Parity with `di2_rouvy.py`:
//! - Full `VK_MAP` and `EXTENDED_KEYS`
//! - `MapVirtualKeyW`, `KEYEVENTF_EXTENDEDKEY`, `KEYEVENTF_KEYUP` (and optional `KEYEVENTF_SCANCODE`)
//! - RAII `KeyDownGuard` ensuring key-up is always sent even on task cancellation or panic
//! - Proactive UIPI detection: caches self `TokenElevation`, inspects foreground and running
//!   `ROUVY.exe` processes via `CreateToolhelp32Snapshot` + `OpenProcess` / `OpenProcessToken`,
//!   treating `ERROR_ACCESS_DENIED (5)` (when self is non-elevated) as `uipi_mismatch = true`

use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::time::Duration;

use crate::ipc_types::SelfTestCheck;

/// Cached `VK_MAP` matching `di2_rouvy.py` 1:1.
fn vk_map() -> &'static BTreeMap<String, u16> {
    static MAP: OnceLock<BTreeMap<String, u16>> = OnceLock::new();
    MAP.get_or_init(|| {
        let mut m = BTreeMap::new();
        m.insert(",".to_string(), 0xBC);
        m.insert("comma".to_string(), 0xBC);
        m.insert(".".to_string(), 0xBE);
        m.insert("period".to_string(), 0xBE);
        m.insert("-".to_string(), 0xBD);
        m.insert("minus".to_string(), 0xBD);
        m.insert("=".to_string(), 0xBB);
        m.insert("plus".to_string(), 0xBB);
        m.insert("space".to_string(), 0x20);
        m.insert("enter".to_string(), 0x0D);
        m.insert("return".to_string(), 0x0D);
        m.insert("esc".to_string(), 0x1B);
        m.insert("escape".to_string(), 0x1B);
        m.insert("left".to_string(), 0x25);
        m.insert("up".to_string(), 0x26);
        m.insert("right".to_string(), 0x27);
        m.insert("down".to_string(), 0x28);

        for c in b'a'..=b'z' {
            let key = (c as char).to_string();
            let vk = (c as char).to_ascii_uppercase() as u16;
            m.insert(key, vk);
        }
        for c in b'0'..=b'9' {
            let key = (c as char).to_string();
            m.insert(key, c as u16);
        }
        for fn_num in 1..=12u16 {
            m.insert(format!("f{fn_num}"), 0x70 + (fn_num - 1));
        }
        m
    })
}

fn is_extended_key(normalized: &str) -> bool {
    matches!(normalized, "left" | "up" | "right" | "down")
}

/// Resolve a key name to `(virtual_key_code, is_extended_key)`.
pub fn resolve_key(key_name: &str) -> Result<(u16, bool), String> {
    let normalized = key_name.trim().to_lowercase();
    let map = vk_map();
    if let Some(&vk) = map.get(&normalized) {
        Ok((vk, is_extended_key(&normalized)))
    } else {
        let supported = map.keys().cloned().collect::<Vec<_>>().join(", ");
        Err(format!(
            "Unsupported key '{key_name}'. Supported keys: {supported}"
        ))
    }
}

/// Power management transitions emitted by the Windows `WM_POWERBROADCAST` watcher.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PowerEvent {
    Suspend,
    Resume,
}

/// Coalesced wakeup signal emitted by Win32 window/shell hooks when foreground focus
/// or top-level desktop windows change.
#[derive(Default)]
pub struct WindowWatchSignal {
    notify: tokio::sync::Notify,
    saw_destroy: std::sync::atomic::AtomicBool,
}

impl WindowWatchSignal {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn signal(&self, destroyed: bool) {
        if destroyed {
            self.saw_destroy
                .store(true, std::sync::atomic::Ordering::Release);
        }
        self.notify.notify_one();
    }

    pub async fn notified(&self) {
        self.notify.notified().await;
    }

    pub fn take_saw_destroy(&self) -> bool {
        self.saw_destroy
            .swap(false, std::sync::atomic::Ordering::AcqRel)
    }
}

/// Fast foreground-only inspection result used in the shift dispatch hot path
/// (avoids `CreateToolhelp32Snapshot` process enumeration on every gear shift).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ForegroundDispatchCheck {
    pub target_focused: bool,
    pub foreground_process_name: Option<String>,
    pub foreground_window_title: Option<String>,
    pub foreground_uipi_blocked: bool,
}

/// Canonical deduplicated list of supported keyboard keys (no duplicate aliases).
/// Aliases like `comma`, `period`, `minus`, `plus`, `return`, and `escape` are
/// still accepted by [`resolve_key`].
pub fn supported_keys() -> Vec<String> {
    let mut keys = vec![
        ",".to_string(),
        ".".to_string(),
        "-".to_string(),
        "=".to_string(),
        "space".to_string(),
        "enter".to_string(),
        "esc".to_string(),
        "left".to_string(),
        "up".to_string(),
        "right".to_string(),
        "down".to_string(),
    ];
    for c in b'a'..=b'z' {
        keys.push((c as char).to_string());
    }
    for c in b'0'..=b'9' {
        keys.push((c as char).to_string());
    }
    for fn_num in 1..=12u16 {
        keys.push(format!("f{fn_num}"));
    }
    keys
}

/// Return the expected Win32 `INPUT` struct size for the current architecture (40 on x64, 28 on x86).
pub fn expected_input_struct_size() -> usize {
    if std::mem::size_of::<usize>() == 8 {
        40
    } else {
        28
    }
}

/// Return the actual `std::mem::size_of::<INPUT>()` on Windows (or expected on non-Windows).
pub fn actual_input_struct_size() -> usize {
    #[cfg(windows)]
    {
        std::mem::size_of::<windows::Win32::UI::Input::KeyboardAndMouse::INPUT>()
    }
    #[cfg(not(windows))]
    {
        expected_input_struct_size()
    }
}

/// RAII drop guard that guarantees a matching key-up is sent if a task is cancelled or panics
/// between key-down and key-up, preventing stuck keys in ROUVY or Windows.
struct KeyDownGuard {
    vk_code: u16,
    extended: bool,
    use_scancode_mode: bool,
    active: bool,
}

impl KeyDownGuard {
    fn new(vk_code: u16, extended: bool, use_scancode_mode: bool) -> Self {
        Self {
            vk_code,
            extended,
            use_scancode_mode,
            active: true,
        }
    }

    fn release(&mut self) -> Result<(), String> {
        if self.active {
            self.active = false;
            send_vk(self.vk_code, self.extended, true, self.use_scancode_mode)
        } else {
            Ok(())
        }
    }
}

impl Drop for KeyDownGuard {
    fn drop(&mut self) {
        if self.active {
            self.active = false;
            let _ = send_vk(self.vk_code, self.extended, true, self.use_scancode_mode);
        }
    }
}

/// Press and release `key_name` `count` times asynchronously without blocking the Tokio runtime,
/// protected by an RAII key-up drop guard.
pub async fn press_key(
    key_name: &str,
    count: u8,
    hold_ms: u64,
    gap_ms: u64,
    use_scancode_mode: bool,
) -> Result<(), String> {
    let (vk_code, extended) = resolve_key(key_name)?;
    let clicks = count.max(1);
    let hold = Duration::from_millis(hold_ms.clamp(5, 500));
    let gap = Duration::from_millis(gap_ms.clamp(5, 500));

    for idx in 0..clicks {
        send_vk(vk_code, extended, false, use_scancode_mode)?;
        let mut guard = KeyDownGuard::new(vk_code, extended, use_scancode_mode);
        tokio::time::sleep(hold).await;
        guard.release()?;
        if idx + 1 < clicks {
            tokio::time::sleep(gap).await;
        }
    }
    Ok(())
}

/// Human-readable OS version string for diagnostic bundles.
pub fn os_version_string() -> String {
    format!("{} ({})", std::env::consts::OS, std::env::consts::ARCH)
}

/// Runtime self-test checks for Win32 struct layout and VK resolution.
pub fn run_win32_self_checks() -> Vec<SelfTestCheck> {
    let mut checks = Vec::new();

    let actual = actual_input_struct_size();
    let expected = expected_input_struct_size();
    let size_ok = actual == expected;
    checks.push(SelfTestCheck {
        name: "Win32 INPUT Struct Layout".to_string(),
        passed: size_ok,
        detail: format!("sizeof(INPUT) = {actual} bytes (expected {expected} bytes)."),
    });

    let keys_ok = resolve_key(",") == Ok((0xBC, false))
        && resolve_key(".") == Ok((0xBE, false))
        && resolve_key("space") == Ok((0x20, false))
        && resolve_key("k") == Ok((0x4B, false))
        && resolve_key("up") == Ok((0x26, true))
        && resolve_key("f1") == Ok((0x70, false))
        && resolve_key("not_a_key").is_err();

    checks.push(SelfTestCheck {
        name: "ROUVY Key & Virtual-Key Map".to_string(),
        passed: keys_ok,
        detail: if keys_ok {
            format!("{} supported keys resolved cleanly (including extended arrow keys).", supported_keys().len())
        } else {
            "Key resolution assertions failed.".to_string()
        },
    });

    checks
}

// ===========================================================================
// Windows Implementation
// ===========================================================================

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Arc, Mutex, OnceLock};

    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_ACCESS_DENIED, HANDLE, HINSTANCE, HWND, LPARAM, LRESULT,
        WPARAM,
    };
    use windows::Win32::Security::{
        GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
        WaitForSingleObject, INFINITE, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC, VIRTUAL_KEY,
    };
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetForegroundWindow, GetMessageW,
        GetWindowLongPtrW, GetWindowTextW, GetWindowThreadProcessId, RegisterClassW,
        RegisterShellHookWindow, RegisterWindowMessageW, SetWindowLongPtrW, SetWindowPos,
        ShowWindow, TranslateMessage, EVENT_SYSTEM_FOREGROUND, GWL_EXSTYLE,
        HSHELL_WINDOWACTIVATED, HSHELL_WINDOWCREATED, HSHELL_WINDOWDESTROYED, HWND_TOPMOST, MSG,
        PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_HIDE,
        SW_SHOWNORMAL, SW_SHOWNOACTIVATE, WINDOW_STYLE, WINEVENT_OUTOFCONTEXT, WM_POWERBROADCAST,
        WNDCLASSW, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    use super::{ForegroundDispatchCheck, PowerEvent, WindowWatchSignal};
    use crate::ipc_types::TargetWindowHealth;

    const HSHELL_RUDEAPPACTIVATED_CODE: u32 = 0x8004;

    /// RAII wrapper around a Win32 `HANDLE` so handles are never leaked.
    struct OwnedHandle(HANDLE);

    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    /// Cached check of whether this bridge process is running elevated (Administrator).
    pub fn is_self_elevated() -> bool {
        static ELEVATED: OnceLock<bool> = OnceLock::new();
        *ELEVATED.get_or_init(|| unsafe {
            let mut token = HANDLE::default();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
                return false;
            }
            let _guard = OwnedHandle(token);
            let mut elevation = TOKEN_ELEVATION::default();
            let mut return_len = 0u32;
            if GetTokenInformation(
                token,
                TokenElevation,
                Some((&mut elevation as *mut TOKEN_ELEVATION).cast::<c_void>()),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut return_len,
            )
            .is_ok()
            {
                elevation.TokenIsElevated != 0
            } else {
                false
            }
        })
    }

    /// Send a single keyboard down/up event via Win32 `SendInput`.
    pub fn send_vk(
        vk_code: u16,
        extended: bool,
        key_up: bool,
        use_scancode_mode: bool,
    ) -> Result<(), String> {
        unsafe {
            let scan_code = MapVirtualKeyW(u32::from(vk_code), MAPVK_VK_TO_VSC) as u16;
            let mut flags = KEYBD_EVENT_FLAGS(0);
            if extended {
                flags |= KEYEVENTF_EXTENDEDKEY;
            }
            if key_up {
                flags |= KEYEVENTF_KEYUP;
            }

            let (w_vk, w_scan) = if use_scancode_mode && scan_code != 0 {
                flags |= KEYEVENTF_SCANCODE;
                (VIRTUAL_KEY(0), scan_code)
            } else {
                (VIRTUAL_KEY(vk_code), scan_code)
            };

            let input = INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: w_vk,
                        wScan: w_scan,
                        dwFlags: flags,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            };

            let sent = SendInput(&[input], size_of::<INPUT>() as i32);
            if sent != 1 {
                let err = GetLastError().0;
                let fg_title = get_foreground_window_title().unwrap_or_else(|| "<unknown>".into());
                return Err(format!(
                    "SendInput blocked/failed (sent={sent}, winerror={err}, focused_window='{fg_title}'). \
                     Windows UIPI blocks keyboard injection when ROUVY runs elevated as Administrator while this app runs normally."
                ));
            }
            Ok(())
        }
    }

    fn get_window_title(hwnd: HWND) -> Option<String> {
        if hwnd.0.is_null() {
            return None;
        }
        let mut buf = [0u16; 512];
        let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
        if len > 0 {
            let title = String::from_utf16_lossy(&buf[..len as usize]);
            if !title.is_empty() {
                return Some(title);
            }
        }
        None
    }

    pub fn get_foreground_window_title() -> Option<String> {
        let hwnd = unsafe { GetForegroundWindow() };
        get_window_title(hwnd)
    }

    fn query_process_image_basename(handle: HANDLE) -> Option<String> {
        let mut buf = [0u16; 1024];
        let mut size = buf.len() as u32;
        unsafe {
            if QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok()
                && size > 0
            {
                let full = String::from_utf16_lossy(&buf[..size as usize]);
                return full
                    .rsplit(['\\', '/'])
                    .next()
                    .map(ToOwned::to_owned);
            }
        }
        None
    }

    /// Inspect a process PID's elevation and image basename.
    /// Returns `(image_basename, is_elevated, access_denied)`.
    fn inspect_process(pid: u32, self_elevated: bool) -> (Option<String>, Option<bool>, bool) {
        if pid == 0 {
            return (None, None, false);
        }

        let access_denied_hr = ERROR_ACCESS_DENIED.to_hresult();

        unsafe {
            match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                Ok(handle) => {
                    let _proc_guard = OwnedHandle(handle);
                    let name = query_process_image_basename(handle);

                    let mut token = HANDLE::default();
                    match OpenProcessToken(handle, TOKEN_QUERY, &mut token) {
                        Ok(()) => {
                            let _tok_guard = OwnedHandle(token);
                            let mut elevation = TOKEN_ELEVATION::default();
                            let mut ret_len = 0u32;
                            if GetTokenInformation(
                                token,
                                TokenElevation,
                                Some((&mut elevation as *mut TOKEN_ELEVATION).cast::<c_void>()),
                                size_of::<TOKEN_ELEVATION>() as u32,
                                &mut ret_len,
                            )
                            .is_ok()
                            {
                                (name, Some(elevation.TokenIsElevated != 0), false)
                            } else {
                                (name, None, false)
                            }
                        }
                        Err(e) if e.code() == access_denied_hr => {
                            // Standard user querying an elevated process token yields ERROR_ACCESS_DENIED (5).
                            let inferred_elevated = if !self_elevated { Some(true) } else { None };
                            (name, inferred_elevated, true)
                        }
                        Err(_) => (name, None, false),
                    }
                }
                Err(e) if e.code() == access_denied_hr => {
                    let inferred_elevated = if !self_elevated { Some(true) } else { None };
                    (None, inferred_elevated, true)
                }
                Err(_) => (None, None, false),
            }
        }
    }

    fn eq_ignore_ascii_case_utf16(slice: &[u16], target_lower_utf16: &[u16]) -> bool {
        if slice.len() != target_lower_utf16.len() {
            return false;
        }
        slice.iter().zip(target_lower_utf16).all(|(&a, &b)| {
            let al = if a < 128 {
                (a as u8).to_ascii_lowercase() as u16
            } else {
                a
            };
            al == b
        })
    }

    /// Snapshot running processes to find PIDs matching `target_process_name` and,
    /// without allocating a `String` per process, recover `fg_pid`'s exe name if needed.
    fn snapshot_processes(target_process_name: &str, fg_pid: u32) -> (Vec<u32>, Option<String>) {
        let mut target_pids = Vec::new();
        let mut fg_fallback_name: Option<String> = None;
        let target_lower_utf16: Vec<u16> = target_process_name
            .encode_utf16()
            .map(|c| {
                if c < 128 {
                    (c as u8).to_ascii_lowercase() as u16
                } else {
                    c
                }
            })
            .collect();

        unsafe {
            let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return (target_pids, fg_fallback_name);
            };
            let _guard = OwnedHandle(snap);

            let mut entry = PROCESSENTRY32W {
                dwSize: size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };

            if Process32FirstW(snap, &mut entry).is_ok() {
                loop {
                    let nul_pos = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let exe_slice = &entry.szExeFile[..nul_pos];
                    if eq_ignore_ascii_case_utf16(exe_slice, &target_lower_utf16) {
                        target_pids.push(entry.th32ProcessID);
                    }
                    if fg_pid != 0 && entry.th32ProcessID == fg_pid && fg_fallback_name.is_none() {
                        fg_fallback_name = Some(String::from_utf16_lossy(exe_slice));
                    }

                    if Process32NextW(snap, &mut entry).is_err() {
                        break;
                    }
                }
            }
        }
        (target_pids, fg_fallback_name)
    }

    /// Inspect the current Windows foreground process, running `ROUVY.exe` processes,
    /// and proactive UIPI elevation compatibility, also returning the matched target PIDs.
    pub fn inspect_target_window_health_with_pids(
        target_process_name: &str,
        focus_guard_active: bool,
    ) -> (TargetWindowHealth, Vec<u32>) {
        let bridge_elevated = is_self_elevated();

        let hwnd = unsafe { GetForegroundWindow() };
        let foreground_window_title = get_window_title(hwnd);
        let mut fg_pid = 0u32;
        if !hwnd.0.is_null() {
            unsafe {
                let _ = GetWindowThreadProcessId(hwnd, Some(&mut fg_pid));
            }
        }

        let (target_pids, fg_fallback_name) = snapshot_processes(target_process_name, fg_pid);
        let rouvy_running = !target_pids.is_empty();

        let (fg_query_name, fg_elevated, fg_access_denied) =
            inspect_process(fg_pid, bridge_elevated);

        // Fallback to ToolHelp snapshot exe name when OpenProcess failed (e.g. elevated window)
        let foreground_process_name = fg_query_name.or(fg_fallback_name);

        let rouvy_focused = foreground_process_name
            .as_deref()
            .is_some_and(|name| name.eq_ignore_ascii_case(target_process_name));

        // Proactively check elevation on ROUVY.exe even before it gains focus,
        // and also catch any elevated foreground window when Focus Guard is OFF.
        let mut rouvy_elevated: Option<bool> = None;
        let mut uipi_mismatch = false;

        if rouvy_focused {
            rouvy_elevated = fg_elevated;
            if !bridge_elevated && (fg_access_denied || fg_elevated == Some(true)) {
                uipi_mismatch = true;
            }
        }

        if rouvy_running && !uipi_mismatch {
            for &pid in &target_pids {
                let (_, elev, denied) = inspect_process(pid, bridge_elevated);
                if elev.is_some() {
                    rouvy_elevated = elev;
                }
                if !bridge_elevated && (denied || elev == Some(true)) {
                    rouvy_elevated = Some(true);
                    uipi_mismatch = true;
                    break;
                }
            }
        }

        // When Focus Guard is OFF, injecting into ANY elevated foreground window is blocked by UIPI.
        let fg_uipi_blocked =
            !bridge_elevated && (fg_access_denied || fg_elevated == Some(true));
        if !focus_guard_active && fg_uipi_blocked {
            uipi_mismatch = true;
        }

        let can_inject = !uipi_mismatch && (!focus_guard_active || rouvy_focused);

        let status_message = if uipi_mismatch {
            if !focus_guard_active && !rouvy_focused && fg_uipi_blocked {
                let fg_name = foreground_process_name
                    .as_deref()
                    .unwrap_or("the active window");
                format!(
                    "{fg_name} is running as Administrator — Windows UIPI will block key injection. \
                     Relaunch this app as Admin or focus a non-elevated window."
                )
            } else {
                format!(
                    "{target_process_name} is running as Administrator — Windows UIPI will block virtual shifting. \
                     Relaunch this app as Admin or start ROUVY normally."
                )
            }
        } else if rouvy_focused {
            "ROUVY is focused — ready to shift.".to_string()
        } else if rouvy_running && focus_guard_active {
            "ROUVY is running in background — Focus Guard protecting other apps.".to_string()
        } else if !rouvy_running && focus_guard_active {
            "ROUVY is not running yet — Focus Guard active.".to_string()
        } else {
            "Focus Guard is OFF — shifts will send keys to whichever window is focused.".to_string()
        };

        let health = TargetWindowHealth {
            rouvy_running,
            rouvy_focused,
            foreground_process_name,
            foreground_window_title,
            bridge_elevated,
            rouvy_elevated,
            uipi_mismatch,
            focus_guard_active,
            can_inject,
            status_message,
        };
        (health, target_pids)
    }

    pub fn inspect_target_window_health(
        target_process_name: &str,
        focus_guard_active: bool,
    ) -> TargetWindowHealth {
        inspect_target_window_health_with_pids(target_process_name, focus_guard_active).0
    }

    /// Lightweight foreground-only check for the hot shift dispatch path (zero ToolHelp snapshot).
    pub fn inspect_foreground_for_dispatch(target_process_name: &str) -> ForegroundDispatchCheck {
        let bridge_elevated = is_self_elevated();
        let hwnd = unsafe { GetForegroundWindow() };
        let foreground_window_title = get_window_title(hwnd);
        let mut fg_pid = 0u32;
        if !hwnd.0.is_null() {
            unsafe {
                let _ = GetWindowThreadProcessId(hwnd, Some(&mut fg_pid));
            }
        }

        let (foreground_process_name, fg_elevated, fg_access_denied) =
            inspect_process(fg_pid, bridge_elevated);
        let foreground_uipi_blocked =
            !bridge_elevated && (fg_access_denied || fg_elevated == Some(true));
        let target_focused = foreground_process_name
            .as_deref()
            .is_some_and(|name| name.eq_ignore_ascii_case(target_process_name));

        ForegroundDispatchCheck {
            target_focused,
            foreground_process_name,
            foreground_window_title,
            foreground_uipi_blocked,
        }
    }

    /// Block briefly until an earlier instance (`pid`) exits so single-instance lock handoff
    /// during `relaunch_as_admin` never races.
    pub fn wait_for_pid_exit(pid: u32, timeout_ms: u32) {
        if pid == 0 {
            return;
        }
        unsafe {
            if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                let _guard = OwnedHandle(handle);
                let _ = WaitForSingleObject(handle, timeout_ms);
            }
        }
    }

    /// Block with 0% CPU until `pid` exits, returning `true` if the wait occurred or `false`
    /// if the process could not be opened for `SYNCHRONIZE` (e.g. elevated process or already exited).
    pub fn watch_pid_exit_blocking(pid: u32) -> bool {
        if pid == 0 {
            return false;
        }
        unsafe {
            if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                let _guard = OwnedHandle(handle);
                let _ = WaitForSingleObject(handle, INFINITE);
                true
            } else {
                false
            }
        }
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    /// Open Windows Bluetooth Settings (`ms-settings:bluetooth`).
    pub fn open_bluetooth_settings() -> Result<(), String> {
        let verb = to_wide_null("open");
        let target = to_wide_null("ms-settings:bluetooth");
        let res = unsafe {
            ShellExecuteW(
                HWND::default(),
                PCWSTR(verb.as_ptr()),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            return Err(format!(
                "ShellExecuteW failed to open Bluetooth settings (code={})",
                res.0 as isize
            ));
        }
        Ok(())
    }

    /// Relaunch the current executable elevated via Windows UAC (`runas`), passing
    /// `--wait-for-pid <current_pid>` so the elevated child waits for this process to exit
    /// and release the single-instance lock.
    pub fn relaunch_as_admin(current_pid: u32) -> Result<(), String> {
        let exe = std::env::current_exe()
            .map_err(|e| format!("Failed to locate current executable: {e}"))?;
        let file: Vec<u16> = exe
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let verb = to_wide_null("runas");
        let params = to_wide_null(&format!("--wait-for-pid {current_pid}"));
        let res = unsafe {
            ShellExecuteW(
                HWND::default(),
                PCWSTR(verb.as_ptr()),
                PCWSTR(file.as_ptr()),
                PCWSTR(params.as_ptr()),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res.0 as isize) <= 32 {
            return Err(format!(
                "UAC elevation cancelled or failed (code={})",
                res.0 as isize
            ));
        }
        Ok(())
    }

    /// Apply `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` to the Mini-HUD HWND without activating it,
    /// so clicking or updating the HUD never steals keyboard focus from ROUVY.
    pub fn apply_hud_noactivate(window: &tauri::WebviewWindow) -> Result<(), String> {
        let raw_hwnd = window
            .hwnd()
            .map_err(|e| format!("Failed to get HUD HWND: {e}"))?;
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_style = (ex_style
                | (WS_EX_NOACTIVATE.0 as isize)
                | (WS_EX_TOOLWINDOW.0 as isize))
                & !(WS_EX_APPWINDOW.0 as isize);
            if new_style != ex_style {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
        Ok(())
    }

    /// Show the Mini-HUD without activating or stealing keyboard focus from ROUVY.
    pub fn show_hud_noactivate(window: &tauri::WebviewWindow) -> Result<(), String> {
        apply_hud_noactivate(window)?;
        let raw_hwnd = window
            .hwnd()
            .map_err(|e| format!("Failed to get HUD HWND: {e}"))?;
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
        Ok(())
    }

    /// Hide the Mini-HUD immediately via Win32 `ShowWindow(SW_HIDE)`.
    pub fn hide_hud(window: &tauri::WebviewWindow) -> Result<(), String> {
        let raw_hwnd = window
            .hwnd()
            .map_err(|e| format!("Failed to get HUD HWND: {e}"))?;
        let hwnd = HWND(raw_hwnd.0);
        unsafe {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        Ok(())
    }

    static POWER_TX: OnceLock<Mutex<Option<tokio::sync::mpsc::UnboundedSender<PowerEvent>>>> =
        OnceLock::new();
    static WINDOW_SIGNAL: OnceLock<Mutex<Option<Arc<WindowWatchSignal>>>> = OnceLock::new();
    static SHELLHOOK_MSG: AtomicU32 = AtomicU32::new(0);

    fn emit_window_signal(destroyed: bool) {
        if let Some(slot) = WINDOW_SIGNAL.get() {
            if let Ok(guard) = slot.lock() {
                if let Some(sig) = guard.as_ref() {
                    sig.signal(destroyed);
                }
            }
        }
    }

    unsafe extern "system" fn win_event_proc(
        _hook: HWINEVENTHOOK,
        _event: u32,
        _hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _id_event_thread: u32,
        _dwms_event_time: u32,
    ) {
        emit_window_signal(false);
    }

    unsafe extern "system" fn system_wndproc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if msg == WM_POWERBROADCAST {
            let evt = match wparam.0 as u32 {
                PBT_APMSUSPEND => Some(PowerEvent::Suspend),
                PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND => Some(PowerEvent::Resume),
                _ => None,
            };
            if let Some(power_evt) = evt {
                if let Some(slot) = POWER_TX.get() {
                    if let Ok(guard) = slot.lock() {
                        if let Some(tx) = guard.as_ref() {
                            let _ = tx.send(power_evt);
                        }
                    }
                }
            }
            return LRESULT(1);
        }

        let shell_msg = SHELLHOOK_MSG.load(Ordering::Relaxed);
        if shell_msg != 0 && msg == shell_msg {
            match wparam.0 as u32 {
                HSHELL_WINDOWDESTROYED => emit_window_signal(true),
                HSHELL_WINDOWCREATED | HSHELL_WINDOWACTIVATED | HSHELL_RUDEAPPACTIVATED_CODE => {
                    emit_window_signal(false);
                }
                _ => {}
            }
            return LRESULT(0);
        }

        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    /// Spawn a dedicated thread hosting a lightweight hidden top-level Win32 window
    /// (never shown, no `WS_VISIBLE` — top-level instead of `HWND_MESSAGE` so Windows
    /// delivers broadcast messages and Shell hook notifications) listening for:
    /// - `WM_POWERBROADCAST` (`PBT_APMSUSPEND`, `PBT_APMRESUMEAUTOMATIC`, `PBT_APMRESUMESUSPEND`)
    /// - `SHELLHOOK` (`HSHELL_WINDOWCREATED`, `HSHELL_WINDOWDESTROYED`, `HSHELL_WINDOWACTIVATED`)
    /// - `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` for instant Alt-Tab / focus transitions.
    pub fn spawn_system_watcher(
        power_tx: tokio::sync::mpsc::UnboundedSender<PowerEvent>,
        window_signal: Arc<WindowWatchSignal>,
    ) {
        let power_slot = POWER_TX.get_or_init(|| Mutex::new(None));
        if let Ok(mut guard) = power_slot.lock() {
            *guard = Some(power_tx);
        }
        let win_slot = WINDOW_SIGNAL.get_or_init(|| Mutex::new(None));
        if let Ok(mut guard) = win_slot.lock() {
            *guard = Some(window_signal);
        }

        let _ = std::thread::Builder::new()
            .name("di2-system-watcher".to_string())
            .spawn(move || unsafe {
                let hinstance: HINSTANCE = GetModuleHandleW(PCWSTR::null())
                    .map(Into::into)
                    .unwrap_or_default();
                let class_name = to_wide_null("Di2ControlSystemWatcherClass");

                let wc = WNDCLASSW {
                    lpfnWndProc: Some(system_wndproc),
                    hInstance: hinstance,
                    lpszClassName: PCWSTR(class_name.as_ptr()),
                    ..Default::default()
                };
                let _ = RegisterClassW(&wc);

                let hwnd = match CreateWindowExW(
                    WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                    PCWSTR(class_name.as_ptr()),
                    PCWSTR::null(),
                    WINDOW_STYLE(0),
                    0,
                    0,
                    0,
                    0,
                    HWND::default(),
                    None,
                    hinstance,
                    None,
                ) {
                    Ok(h) => h,
                    Err(err) => {
                        tracing::warn!("Failed to create Win32 system watcher window: {err}");
                        return;
                    }
                };

                let shell_name = to_wide_null("SHELLHOOK");
                let shell_msg_id = RegisterWindowMessageW(PCWSTR(shell_name.as_ptr()));
                let shell_ok = shell_msg_id != 0 && RegisterShellHookWindow(hwnd).as_bool();
                if shell_ok {
                    SHELLHOOK_MSG.store(shell_msg_id, Ordering::Relaxed);
                } else {
                    tracing::warn!("RegisterShellHookWindow failed; falling back to foreground hook only.");
                }

                let fg_hook = SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    None,
                    Some(win_event_proc),
                    0,
                    0,
                    WINEVENT_OUTOFCONTEXT,
                );
                if fg_hook.is_invalid() {
                    tracing::warn!("SetWinEventHook(EVENT_SYSTEM_FOREGROUND) returned null handle.");
                }

                tracing::info!(
                    shell_hook = shell_ok,
                    foreground_hook = !fg_hook.is_invalid(),
                    "Started event-driven Windows system watcher (power + window lifecycle)."
                );
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    }
}

#[cfg(not(windows))]
mod platform {
    use std::sync::Arc;

    use super::{ForegroundDispatchCheck, PowerEvent, WindowWatchSignal};
    use crate::ipc_types::TargetWindowHealth;

    pub fn is_self_elevated() -> bool {
        false
    }

    pub fn send_vk(
        _vk_code: u16,
        _extended: bool,
        _key_up: bool,
        _use_scancode_mode: bool,
    ) -> Result<(), String> {
        Err("Windows SendInput keyboard emulation only supports Windows.".to_string())
    }

    pub fn inspect_target_window_health_with_pids(
        target_process_name: &str,
        focus_guard_active: bool,
    ) -> (TargetWindowHealth, Vec<u32>) {
        (
            inspect_target_window_health(target_process_name, focus_guard_active),
            Vec::new(),
        )
    }

    pub fn inspect_target_window_health(
        _target_process_name: &str,
        focus_guard_active: bool,
    ) -> TargetWindowHealth {
        TargetWindowHealth {
            focus_guard_active,
            status_message: "Windows foreground monitoring unavailable on this OS.".to_string(),
            ..TargetWindowHealth::default()
        }
    }

    pub fn inspect_foreground_for_dispatch(_target_process_name: &str) -> ForegroundDispatchCheck {
        ForegroundDispatchCheck {
            target_focused: false,
            foreground_process_name: None,
            foreground_window_title: None,
            foreground_uipi_blocked: false,
        }
    }

    pub fn wait_for_pid_exit(_pid: u32, _timeout_ms: u32) {}

    pub fn watch_pid_exit_blocking(_pid: u32) -> bool {
        false
    }

    pub fn open_bluetooth_settings() -> Result<(), String> {
        Err("Windows Bluetooth Settings is only available on Windows.".to_string())
    }

    pub fn relaunch_as_admin(_current_pid: u32) -> Result<(), String> {
        Err("Admin relaunch is only available on Windows.".to_string())
    }

    pub fn apply_hud_noactivate(_window: &tauri::WebviewWindow) -> Result<(), String> {
        Ok(())
    }

    pub fn show_hud_noactivate(window: &tauri::WebviewWindow) -> Result<(), String> {
        let _ = window.show();
        Ok(())
    }

    pub fn hide_hud(window: &tauri::WebviewWindow) -> Result<(), String> {
        let _ = window.hide();
        Ok(())
    }

    pub fn spawn_system_watcher(
        _power_tx: tokio::sync::mpsc::UnboundedSender<PowerEvent>,
        _window_signal: Arc<WindowWatchSignal>,
    ) {
    }
}

pub use platform::{
    apply_hud_noactivate, hide_hud, inspect_foreground_for_dispatch,
    inspect_target_window_health, inspect_target_window_health_with_pids, is_self_elevated,
    open_bluetooth_settings, relaunch_as_admin, send_vk, show_hud_noactivate, spawn_system_watcher,
    wait_for_pid_exit, watch_pid_exit_blocking,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_win32_input_struct_size() {
        assert_eq!(actual_input_struct_size(), expected_input_struct_size());
    }

    #[test]
    fn test_vk_map_parity_with_python() {
        assert_eq!(resolve_key(","), Ok((0xBC, false)));
        assert_eq!(resolve_key("comma"), Ok((0xBC, false)));
        assert_eq!(resolve_key("."), Ok((0xBE, false)));
        assert_eq!(resolve_key("period"), Ok((0xBE, false)));
        assert_eq!(resolve_key("-"), Ok((0xBD, false)));
        assert_eq!(resolve_key("="), Ok((0xBB, false)));
        assert_eq!(resolve_key("space"), Ok((0x20, false)));
        assert_eq!(resolve_key("enter"), Ok((0x0D, false)));
        assert_eq!(resolve_key("esc"), Ok((0x1B, false)));
        assert_eq!(resolve_key("k"), Ok((0x4B, false)));
        assert_eq!(resolve_key("a"), Ok((0x41, false)));
        assert_eq!(resolve_key("z"), Ok((0x5A, false)));
        assert_eq!(resolve_key("0"), Ok((0x30, false)));
        assert_eq!(resolve_key("9"), Ok((0x39, false)));
        assert_eq!(resolve_key("left"), Ok((0x25, true)));
        assert_eq!(resolve_key("up"), Ok((0x26, true)));
        assert_eq!(resolve_key("right"), Ok((0x27, true)));
        assert_eq!(resolve_key("down"), Ok((0x28, true)));
        assert_eq!(resolve_key("f1"), Ok((0x70, false)));
        assert_eq!(resolve_key("f12"), Ok((0x7B, false)));
        assert!(resolve_key("not_a_key").is_err());
    }

    #[test]
    fn test_target_window_health_runs_safely() {
        let health = inspect_target_window_health("ROUVY.exe", true);
        assert!(health.focus_guard_active);
        assert!(!health.status_message.is_empty());
    }

    #[test]
    fn test_supported_keys_are_canonical_and_deduplicated() {
        let keys = supported_keys();
        // 4 punctuation + 3 control + 4 arrows + 26 letters + 10 digits + 12 F-keys = 59
        assert_eq!(keys.len(), 59);

        let unique: std::collections::HashSet<&String> = keys.iter().collect();
        assert_eq!(unique.len(), keys.len(), "supported_keys must not contain duplicates");

        // Canonical keys present
        for expected in [
            ",", ".", "-", "=", "space", "enter", "esc", "left", "up", "right", "down", "a", "z",
            "0", "9", "f1", "f12",
        ] {
            assert!(
                keys.iter().any(|k| k == expected),
                "missing canonical key '{expected}'"
            );
            assert!(resolve_key(expected).is_ok());
        }

        // Duplicate aliases excluded from supported_keys() but STILL accepted by resolve_key()
        for alias in ["comma", "period", "minus", "plus", "return", "escape"] {
            assert!(
                !keys.iter().any(|k| k == alias),
                "alias '{alias}' must not appear in canonical supported_keys()"
            );
            assert!(
                resolve_key(alias).is_ok(),
                "alias '{alias}' must still resolve in resolve_key()"
            );
        }
    }
}
