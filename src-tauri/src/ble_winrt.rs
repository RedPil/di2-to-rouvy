//! Pure Rust Windows WinRT BLE implementation (`windows@0.58.0`) for Shimano Di2 D-Fly.
//!
//! All synchronous WinRT `IAsyncOperation::get()` calls run inside `tokio::task::spawn_blocking`
//! so the Tauri/Tokio async executor is never blocked.
//!
//! Capabilities:
//! - Active BLE advertisement scanning with scan-time RSSI, service UUID matching, and `IsPaired` probe
//! - WinRT Custom Pairing with `ProvidePin` handler (default PIN `"000000"`)
//! - GATT service/characteristic dump (`dump_gatt_services`)
//! - Live Di2 D-Fly connection: locates `000018ef-...` / `00002ac2...`, reads initial value snapshot,
//!   best-effort SIG Battery (`0x180F`/`0x2A19`) & Device Info (`0x180A`), subscribes to BLE
//!   Indications (`Indicate`), monitors `ConnectionStatusChanged`, and unsubscribes cleanly on stop.

use tokio::sync::mpsc;

use crate::ipc_types::{
    BleDeviceInfo, GattServiceDump, PairDeviceResult, PairingState, DEFAULT_PAIRING_PIN,
    DI2_NAME_HINTS, DI2_SERVICE_UUID,
};

/// Optional SIG standard UUIDs probed best-effort on connect (never fabricated).
pub const SIG_BATTERY_SERVICE_UUID: &str = "0000180f-0000-1000-8000-00805f9b34fb";
pub const SIG_BATTERY_LEVEL_CHAR_UUID: &str = "00002a19-0000-1000-8000-00805f9b34fb";
pub const SIG_DEVICE_INFO_SERVICE_UUID: &str = "0000180a-0000-1000-8000-00805f9b34fb";
pub const SIG_MODEL_NUMBER_CHAR_UUID: &str = "00002a24-0000-1000-8000-00805f9b34fb";
pub const SIG_FIRMWARE_REV_CHAR_UUID: &str = "00002a26-0000-1000-8000-00805f9b34fb";

/// Metadata returned when a Di2 GATT session successfully subscribes to D-Fly indications.
#[derive(Debug, Clone)]
pub struct ConnectedSessionInfo {
    pub address: String,
    pub device_name: Option<String>,
    pub characteristic_uuid: String,
    pub pairing_state: PairingState,
    pub battery_percent: Option<u8>,
    pub model_number: Option<String>,
    pub firmware_revision: Option<String>,
}

/// Events emitted by an active WinRT BLE listening session back to `BridgeEngine`.
#[derive(Debug, Clone)]
pub enum BleSessionEvent {
    Connected(ConnectedSessionInfo),
    InitialSnapshot(Vec<u8>),
    Packet(Vec<u8>),
    Disconnected { reason: Option<String> },
}

/// Format a 48-bit Bluetooth address integer as `"AA:BB:CC:DD:EE:FF"`.
pub fn format_ble_address(addr: u64) -> String {
    format!(
        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
        (addr >> 40) & 0xFF,
        (addr >> 32) & 0xFF,
        (addr >> 24) & 0xFF,
        (addr >> 16) & 0xFF,
        (addr >> 8) & 0xFF,
        addr & 0xFF,
    )
}

/// Parse `"AA:BB:CC:DD:EE:FF"`, `"AA-BB-CC-DD-EE-FF"`, or `"AABBCCDDEEFF"` into a 48-bit `u64`.
pub fn parse_ble_address(address: &str) -> Result<u64, String> {
    let hex_only: String = address
        .trim()
        .chars()
        .filter(|c| *c != ':' && *c != '-' && !c.is_whitespace())
        .collect();
    if hex_only.len() != 12 {
        return Err(format!(
            "Invalid Bluetooth MAC address '{address}' (expected 12 hex digits, e.g. AA:BB:CC:DD:EE:FF)."
        ));
    }
    u64::from_str_radix(&hex_only, 16)
        .map_err(|_| format!("Invalid hexadecimal characters in Bluetooth address '{address}'."))
}

/// Match heuristic mirroring `di2_rouvy.py::_is_di2_match`.
pub fn is_di2_match(name: Option<&str>, service_uuids: &[String], name_filter: Option<&str>) -> bool {
    let lower_name = name.unwrap_or("").to_lowercase();
    if let Some(filter) = name_filter.map(str::trim).filter(|f| !f.is_empty()) {
        if lower_name.contains(&filter.to_lowercase()) {
            return true;
        }
    }
    if service_uuids
        .iter()
        .any(|u| u.eq_ignore_ascii_case(DI2_SERVICE_UUID))
    {
        return true;
    }
    DI2_NAME_HINTS.iter().any(|hint| lower_name.contains(hint))
}

/// Pick the best Shimano Di2 candidate from scan results (prefers exact Shimano Di2 service UUID).
pub fn select_best_di2_candidate(devices: &[BleDeviceInfo]) -> Option<BleDeviceInfo> {
    devices
        .iter()
        .filter(|d| d.is_di2_match)
        .max_by_key(|d| {
            let rssi_score = i32::from(d.rssi.unwrap_or(-100));
            let uuid_bonus = if d
                .service_uuids
                .iter()
                .any(|u| u.eq_ignore_ascii_case(DI2_SERVICE_UUID))
            {
                200
            } else {
                0
            };
            rssi_score + uuid_bonus
        })
        .cloned()
}

/// Handle used to request graceful termination of an active BLE session.
#[derive(Clone)]
pub struct BleStopHandle {
    state: std::sync::Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>,
}

impl BleStopHandle {
    pub fn new() -> Self {
        Self {
            state: std::sync::Arc::new((std::sync::Mutex::new(false), std::sync::Condvar::new())),
        }
    }

    pub fn stop(&self) {
        let (lock, cvar) = &*self.state;
        if let Ok(mut stopped) = lock.lock() {
            *stopped = true;
            cvar.notify_all();
        }
    }

    pub fn is_stopped(&self) -> bool {
        let (lock, _) = &*self.state;
        lock.lock().map(|g| *g).unwrap_or(true)
    }

    pub fn wait_until_stopped(&self) {
        let (lock, cvar) = &*self.state;
        if let Ok(mut stopped) = lock.lock() {
            while !*stopped {
                match cvar.wait(stopped) {
                    Ok(guard) => stopped = guard,
                    Err(_) => break,
                }
            }
        }
    }

    /// Wait up to `duration` for `stop()` to be called. Returns `true` if stopped.
    pub fn wait_timeout(&self, duration: std::time::Duration) -> bool {
        let deadline = std::time::Instant::now() + duration;
        let (lock, cvar) = &*self.state;
        if let Ok(mut stopped) = lock.lock() {
            while !*stopped {
                let now = std::time::Instant::now();
                if now >= deadline {
                    return false;
                }
                match cvar.wait_timeout(stopped, deadline - now) {
                    Ok((guard, _)) => stopped = guard,
                    Err(_) => return true,
                }
            }
            true
        } else {
            true
        }
    }
}

impl Default for BleStopHandle {
    fn default() -> Self {
        Self::new()
    }
}

/// Scan nearby BLE devices actively for `timeout_secs` seconds.
pub async fn scan_ble_devices(
    timeout_secs: f64,
    name_filter: Option<String>,
) -> Result<Vec<BleDeviceInfo>, String> {
    scan_ble_devices_with_stop(timeout_secs, name_filter, None).await
}

/// Scan nearby BLE devices actively for `timeout_secs` seconds, cancellable via `stop_handle`.
pub async fn scan_ble_devices_with_stop(
    timeout_secs: f64,
    name_filter: Option<String>,
    stop_handle: Option<BleStopHandle>,
) -> Result<Vec<BleDeviceInfo>, String> {
    let clamped = if timeout_secs.is_finite() {
        timeout_secs.clamp(1.0, 30.0)
    } else {
        8.0
    };
    tokio::task::spawn_blocking(move || {
        platform::scan_ble_devices_blocking(clamped, name_filter, stop_handle)
    })
    .await
    .map_err(|e| format!("BLE scan task panicked: {e}"))?
}

/// Pair with a Di2 BLE device via WinRT Custom Pairing (`ProvidePin`, default `"000000"`).
pub async fn pair_ble_device(
    address: String,
    pin: Option<String>,
) -> Result<PairDeviceResult, String> {
    let addr_num = parse_ble_address(&address)?;
    let pin_str = pin
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| DEFAULT_PAIRING_PIN.to_string());
    tokio::task::spawn_blocking(move || platform::pair_ble_device_blocking(addr_num, pin_str))
        .await
        .map_err(|e| format!("BLE pairing task panicked: {e}"))?
}

/// Connect temporarily to `address` and dump all GATT services, characteristics, and readable values.
pub async fn dump_gatt_services(address: String) -> Result<Vec<GattServiceDump>, String> {
    let addr_num = parse_ble_address(&address)?;
    tokio::task::spawn_blocking(move || platform::dump_gatt_services_blocking(addr_num))
        .await
        .map_err(|e| format!("GATT dump task panicked: {e}"))?
}

/// Connect to a Di2 BLE peripheral, subscribe to `00002ac2` indications, and stream events until
/// either the peripheral disconnects or `stop_handle.stop()` is triggered.
pub async fn connect_and_listen(
    address: String,
    fallback_name: Option<String>,
    event_tx: mpsc::UnboundedSender<BleSessionEvent>,
    stop_handle: BleStopHandle,
) -> Result<(), String> {
    let addr_num = parse_ble_address(&address)?;
    tokio::task::spawn_blocking(move || {
        platform::connect_and_listen_blocking(addr_num, fallback_name, event_tx, stop_handle)
    })
    .await
    .map_err(|e| format!("BLE listener task panicked: {e}"))?
}

// ===========================================================================
// Windows WinRT BLE Implementation
// ===========================================================================

#[cfg(windows)]
mod platform {
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Condvar, Mutex};
    use std::time::{Duration, Instant};

    use tokio::sync::mpsc;
    use windows::core::{Interface, RuntimeType, GUID, HSTRING, IInspectable};
    use windows::Devices::Bluetooth::Advertisement::{
        BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher,
        BluetoothLEScanningMode,
    };
    use windows::Devices::Bluetooth::GenericAttributeProfile::{
        GattCharacteristic, GattCharacteristicProperties,
        GattClientCharacteristicConfigurationDescriptorValue, GattCommunicationStatus,
        GattDeviceService, GattValueChangedEventArgs,
    };
    use windows::Devices::Bluetooth::{
        BluetoothCacheMode, BluetoothConnectionStatus, BluetoothLEDevice,
    };
    use windows::Devices::Enumeration::{
        DeviceInformationCustomPairing, DevicePairingKinds, DevicePairingRequestedEventArgs,
        DevicePairingResultStatus, DeviceUnpairingResultStatus,
    };
    use windows::Foundation::{
        AsyncOperationCompletedHandler, IAsyncInfo, IAsyncOperation, TypedEventHandler,
    };
    use windows::Storage::Streams::{DataReader, IBuffer};
    use windows::Win32::Foundation::{S_FALSE, S_OK};
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    use super::{
        format_ble_address, is_di2_match, BleSessionEvent, BleStopHandle, ConnectedSessionInfo,
        SIG_BATTERY_LEVEL_CHAR_UUID, SIG_BATTERY_SERVICE_UUID, SIG_DEVICE_INFO_SERVICE_UUID,
        SIG_FIRMWARE_REV_CHAR_UUID, SIG_MODEL_NUMBER_CHAR_UUID,
    };
    use crate::ipc_types::{
        BleDeviceInfo, GattCharacteristicDump, GattServiceDump, PairDeviceResult, PairingState,
        DI2_BUTTON_CHAR_PREFIX, DI2_BUTTON_CHAR_UUIDS, DI2_SERVICE_UUID,
    };

    const TIMEOUT_CONNECT: Duration = Duration::from_secs(8);
    const TIMEOUT_SCAN_PROBE: Duration = Duration::from_millis(2500);
    const TIMEOUT_GATT_SERVICES: Duration = Duration::from_secs(10);
    const TIMEOUT_GATT_CHARS: Duration = Duration::from_secs(8);
    const TIMEOUT_GATT_READ: Duration = Duration::from_secs(5);
    const TIMEOUT_CCCD_ENABLE: Duration = Duration::from_secs(8);
    const TIMEOUT_CCCD_DISABLE: Duration = Duration::from_millis(1500);
    const TIMEOUT_UNPAIR: Duration = Duration::from_secs(10);
    const TIMEOUT_PAIR: Duration = Duration::from_secs(30);

    /// RAII COM MTA guard that balances `CoInitializeEx` with `CoUninitialize`.
    struct ComGuard {
        should_uninit: bool,
    }

    impl ComGuard {
        fn init_mta() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            Self {
                should_uninit: hr == S_OK || hr == S_FALSE,
            }
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.should_uninit {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    /// RAII guard ensuring `BluetoothLEDevice::Close()` always runs even on early returns.
    struct BleDeviceGuard(BluetoothLEDevice);

    impl std::ops::Deref for BleDeviceGuard {
        type Target = BluetoothLEDevice;
        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    impl Drop for BleDeviceGuard {
        fn drop(&mut self) {
            let _ = self.0.Close();
        }
    }

    /// RAII guard ensuring all `GattDeviceService` handles are closed on every exit path.
    struct GattServicesGuard(Vec<GattDeviceService>);

    impl std::ops::Deref for GattServicesGuard {
        type Target = [GattDeviceService];
        fn deref(&self) -> &Self::Target {
            &self.0
        }
    }

    impl Drop for GattServicesGuard {
        fn drop(&mut self) {
            for svc in &self.0 {
                let _ = svc.Close();
            }
        }
    }

    /// Wait for a WinRT `IAsyncOperation<T>` with a bounded timeout and optional cancellation
    /// via `BleStopHandle`. On timeout or stop, invokes `IAsyncInfo::Cancel()` so a wedged
    /// Windows Bluetooth stack never blocks a worker thread forever.
    fn wait_async_op<T>(
        op: &IAsyncOperation<T>,
        timeout: Duration,
        stop_handle: Option<&BleStopHandle>,
        label: &str,
    ) -> Result<T, String>
    where
        T: RuntimeType + 'static,
    {
        let signal = Arc::new((Mutex::new(false), Condvar::new()));
        let signal_cb = Arc::clone(&signal);

        let handler = AsyncOperationCompletedHandler::<T>::new(move |_, _| {
            let (lock, cvar) = &*signal_cb;
            if let Ok(mut done) = lock.lock() {
                *done = true;
                cvar.notify_all();
            }
            Ok(())
        });

        op.SetCompleted(&handler)
            .map_err(|e| format!("{label} failed to attach completion handler: {e}"))?;

        let deadline = Instant::now() + timeout;
        let (lock, cvar) = &*signal;
        let mut done = lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        while !*done {
            if stop_handle.is_some_and(BleStopHandle::is_stopped) {
                drop(done);
                if let Ok(info) = op.cast::<IAsyncInfo>() {
                    let _ = info.Cancel();
                }
                return Err(format!("{label} cancelled."));
            }

            let now = Instant::now();
            if now >= deadline {
                drop(done);
                if let Ok(info) = op.cast::<IAsyncInfo>() {
                    let _ = info.Cancel();
                }
                return Err(format!(
                    "{label} timed out after {:.1}s (Bluetooth stack did not respond).",
                    timeout.as_secs_f64()
                ));
            }

            let remaining = deadline - now;
            let step = if stop_handle.is_some() {
                remaining.min(Duration::from_millis(100))
            } else {
                remaining
            };

            match cvar.wait_timeout(done, step) {
                Ok((guard, _)) => done = guard,
                Err(poisoned) => done = poisoned.into_inner().0,
            }
        }
        drop(done);

        op.GetResults()
            .map_err(|e| format!("{label} failed: {e}"))
    }

    fn guid_to_uuid(g: GUID) -> String {
        format!(
            "{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
            g.data1,
            g.data2,
            g.data3,
            g.data4[0],
            g.data4[1],
            g.data4[2],
            g.data4[3],
            g.data4[4],
            g.data4[5],
            g.data4[6],
            g.data4[7],
        )
    }

    fn ibuffer_to_vec(buffer: &IBuffer) -> windows::core::Result<Vec<u8>> {
        let len = buffer.Length()? as usize;
        if len == 0 {
            return Ok(Vec::new());
        }
        let reader = DataReader::FromBuffer(buffer)?;
        let mut bytes = vec![0u8; len];
        reader.ReadBytes(&mut bytes)?;
        Ok(bytes)
    }

    fn known_service_description(uuid: &str) -> Option<String> {
        let lower = uuid.to_lowercase();
        match lower.as_str() {
            DI2_SERVICE_UUID => Some("Shimano Di2 Custom Service".to_string()),
            SIG_BATTERY_SERVICE_UUID => Some("Battery Service".to_string()),
            SIG_DEVICE_INFO_SERVICE_UUID => Some("Device Information".to_string()),
            "00001800-0000-1000-8000-00805f9b34fb" => Some("Generic Access".to_string()),
            "00001801-0000-1000-8000-00805f9b34fb" => Some("Generic Attribute".to_string()),
            _ => None,
        }
    }

    fn describe_properties(props: GattCharacteristicProperties) -> Vec<String> {
        let mut out = Vec::new();
        if props.contains(GattCharacteristicProperties::Broadcast) {
            out.push("broadcast".to_string());
        }
        if props.contains(GattCharacteristicProperties::Read) {
            out.push("read".to_string());
        }
        if props.contains(GattCharacteristicProperties::WriteWithoutResponse) {
            out.push("write-without-response".to_string());
        }
        if props.contains(GattCharacteristicProperties::Write) {
            out.push("write".to_string());
        }
        if props.contains(GattCharacteristicProperties::Notify) {
            out.push("notify".to_string());
        }
        if props.contains(GattCharacteristicProperties::Indicate) {
            out.push("indicate".to_string());
        }
        if props.contains(GattCharacteristicProperties::AuthenticatedSignedWrites) {
            out.push("authenticated-signed-writes".to_string());
        }
        out
    }

    fn format_bytes_hex(bytes: &[u8]) -> String {
        bytes
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn format_bytes_ascii(bytes: &[u8]) -> String {
        bytes
            .iter()
            .map(|&b| if (32..127).contains(&b) { b as char } else { '.' })
            .collect()
    }

    fn probe_device_name_and_pairing(
        addr: u64,
        stop_handle: Option<&BleStopHandle>,
    ) -> (Option<String>, Option<bool>) {
        let Ok(op) = BluetoothLEDevice::FromBluetoothAddressAsync(addr) else {
            return (None, None);
        };
        let Ok(device) = wait_async_op(&op, TIMEOUT_SCAN_PROBE, stop_handle, "BLE device probe")
        else {
            return (None, None);
        };
        let device = BleDeviceGuard(device);
        let name = device
            .Name()
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty());
        let is_paired = device
            .DeviceInformation()
            .ok()
            .and_then(|info| info.Pairing().ok())
            .and_then(|pairing| pairing.IsPaired().ok());
        (name, is_paired)
    }

    struct RawScanEntry {
        address_numeric: u64,
        name: Option<String>,
        rssi: Option<i16>,
        service_uuids: HashSet<String>,
    }

    pub fn scan_ble_devices_blocking(
        timeout_secs: f64,
        name_filter: Option<String>,
        stop_handle: Option<BleStopHandle>,
    ) -> Result<Vec<BleDeviceInfo>, String> {
        let _com = ComGuard::init_mta();

        let watcher = BluetoothLEAdvertisementWatcher::new()
            .map_err(|e| format!("Failed to create WinRT BLE watcher: {e}"))?;
        let _ = watcher.SetScanningMode(BluetoothLEScanningMode::Active);

        let entries: Arc<Mutex<HashMap<u64, RawScanEntry>>> = Arc::new(Mutex::new(HashMap::new()));
        let entries_cb = Arc::clone(&entries);

        let handler = TypedEventHandler::<
            BluetoothLEAdvertisementWatcher,
            BluetoothLEAdvertisementReceivedEventArgs,
        >::new(move |_, args| {
            let Some(args) = args.as_ref() else {
                return Ok(());
            };
            let addr = args.BluetoothAddress()?;
            let rssi = args.RawSignalStrengthInDBm().ok();
            let adv = args.Advertisement()?;
            let local_name = adv
                .LocalName()
                .ok()
                .map(|s| s.to_string())
                .filter(|s| !s.trim().is_empty());

            let mut uuids = Vec::new();
            if let Ok(list) = adv.ServiceUuids() {
                let count = list.Size().unwrap_or(0);
                for i in 0..count {
                    if let Ok(g) = list.GetAt(i) {
                        uuids.push(guid_to_uuid(g));
                    }
                }
            }

            if let Ok(mut map) = entries_cb.lock() {
                let entry = map.entry(addr).or_insert_with(|| RawScanEntry {
                    address_numeric: addr,
                    name: None,
                    rssi: None,
                    service_uuids: HashSet::new(),
                });
                if let Some(r) = rssi {
                    entry.rssi = Some(match entry.rssi {
                        Some(prev) => prev.max(r),
                        None => r,
                    });
                }
                if local_name.is_some() {
                    entry.name = local_name;
                }
                for u in uuids {
                    entry.service_uuids.insert(u);
                }
            }
            Ok(())
        });

        let token = watcher
            .Received(&handler)
            .map_err(|e| format!("Failed to register BLE watcher handler: {e}"))?;

        if let Err(e) = watcher.Start() {
            let _ = watcher.RemoveReceived(token);
            return Err(format!(
                "Failed to start BLE scan (ensure Windows Bluetooth radio is turned on): {e}"
            ));
        }

        let scan_duration = Duration::from_secs_f64(timeout_secs);
        if let Some(ref stop) = stop_handle {
            let _ = stop.wait_timeout(scan_duration);
        } else {
            std::thread::sleep(scan_duration);
        }
        let _ = watcher.Stop();
        let _ = watcher.RemoveReceived(token);

        if stop_handle.as_ref().is_some_and(BleStopHandle::is_stopped) {
            return Ok(Vec::new());
        }

        let raw_list: Vec<RawScanEntry> = match entries.lock() {
            Ok(mut guard) => guard.drain().map(|(_, v)| v).collect(),
            Err(_) => Vec::new(),
        };

        let mut results: Vec<BleDeviceInfo> = Vec::with_capacity(raw_list.len());
        for item in raw_list {
            if stop_handle.as_ref().is_some_and(BleStopHandle::is_stopped) {
                break;
            }

            let mut service_uuids: Vec<String> = item.service_uuids.into_iter().collect();
            service_uuids.sort();

            let mut name = item.name;
            let initial_match = is_di2_match(name.as_deref(), &service_uuids, name_filter.as_deref());

            // Only probe Windows pairing status & cached device name for Di2 candidates
            // (with bounded timeout) so dense BLE rooms never stall for 20-60 seconds.
            let is_paired = if initial_match {
                let (cached_name, paired) =
                    probe_device_name_and_pairing(item.address_numeric, stop_handle.as_ref());
                if name.is_none() {
                    name = cached_name;
                }
                paired
            } else {
                None
            };

            let matched = is_di2_match(name.as_deref(), &service_uuids, name_filter.as_deref());

            results.push(BleDeviceInfo {
                address: format_ble_address(item.address_numeric),
                address_numeric: item.address_numeric,
                name,
                rssi: item.rssi,
                is_di2_match: matched,
                service_uuids,
                is_paired,
            });
        }

        results.sort_by(|a, b| {
            b.is_di2_match
                .cmp(&a.is_di2_match)
                .then_with(|| b.rssi.unwrap_or(-999).cmp(&a.rssi.unwrap_or(-999)))
        });

        Ok(results)
    }

    pub fn pair_ble_device_blocking(
        address_numeric: u64,
        pin: String,
    ) -> Result<PairDeviceResult, String> {
        let _com = ComGuard::init_mta();

        let open_op = BluetoothLEDevice::FromBluetoothAddressAsync(address_numeric)
            .map_err(|e| format!("Failed to open BLE device handle: {e}"))?;
        let device = BleDeviceGuard(
            wait_async_op(&open_op, TIMEOUT_CONNECT, None, "Open BLE device for pairing")
                .map_err(|e| {
                    format!(
                        "Could not reach Di2 device (ensure it is awake and in pairing mode): {e}"
                    )
                })?,
        );

        let dev_info = device
            .DeviceInformation()
            .map_err(|e| format!("Failed to read DeviceInformation: {e}"))?;
        let pairing = dev_info
            .Pairing()
            .map_err(|e| format!("Failed to read Windows pairing object: {e}"))?;

        if pairing.IsPaired().unwrap_or(false) {
            tracing::info!(
                "Di2 {:012X} is already paired in Windows — calling UnpairAsync() to clear any stale bond before fresh pairing.",
                address_numeric
            );
            let unpair_res = pairing
                .UnpairAsync()
                .map_err(|e| format!("Failed to start WinRT UnpairAsync: {e}"))
                .and_then(|op| {
                    wait_async_op(&op, TIMEOUT_UNPAIR, None, "Clear stale Bluetooth bond")
                });

            match unpair_res {
                Ok(res) => {
                    let status = res
                        .Status()
                        .unwrap_or(DeviceUnpairingResultStatus::Failed);
                    match status {
                        DeviceUnpairingResultStatus::Unpaired
                        | DeviceUnpairingResultStatus::AlreadyUnpaired => {
                            tracing::info!(
                                "Cleared previous Windows Bluetooth bond ({status:?}); waiting 400ms before re-pairing."
                            );
                            std::thread::sleep(Duration::from_millis(400));
                        }
                        other => {
                            tracing::warn!("WinRT UnpairAsync returned {other:?}.");
                            return Ok(PairDeviceResult {
                                success: false,
                                pairing_state: PairingState::StaleBond,
                                message: format!(
                                    "Could not clear existing Windows Bluetooth pairing ({other:?}). \
                                     Open Windows Bluetooth Settings, remove Shimano Di2 manually, \
                                     hold the rear derailleur button until the blue LED flashes, and try again."
                                ),
                            });
                        }
                    }
                }
                Err(e) => {
                    tracing::warn!("WinRT UnpairAsync error: {e}");
                    return Ok(PairDeviceResult {
                        success: false,
                        pairing_state: PairingState::StaleBond,
                        message: format!(
                            "Could not clear existing Windows Bluetooth pairing ({e}). \
                             Open Windows Bluetooth Settings, remove Shimano Di2 manually, \
                             hold the rear derailleur button until the blue LED flashes, and try again."
                        ),
                    });
                }
            }
        }

        let custom = pairing
            .Custom()
            .map_err(|e| format!("Failed to access WinRT Custom Pairing API: {e}"))?;

        let pin_for_cb = pin.clone();
        let handler = TypedEventHandler::<
            DeviceInformationCustomPairing,
            DevicePairingRequestedEventArgs,
        >::new(move |_, args| {
            let Some(args) = args.as_ref() else {
                return Ok(());
            };
            match args.PairingKind()? {
                DevicePairingKinds::ProvidePin => {
                    let hpin = HSTRING::from(pin_for_cb.as_str());
                    args.AcceptWithPin(&hpin)?;
                }
                DevicePairingKinds::ConfirmOnly
                | DevicePairingKinds::ConfirmPinMatch
                | DevicePairingKinds::DisplayPin => {
                    args.Accept()?;
                }
                _ => {
                    args.Accept()?;
                }
            }
            Ok(())
        });

        let token = custom
            .PairingRequested(&handler)
            .map_err(|e| format!("Failed to register PairingRequested callback: {e}"))?;

        let kinds = DevicePairingKinds::ProvidePin
            | DevicePairingKinds::ConfirmOnly
            | DevicePairingKinds::ConfirmPinMatch;

        let pair_res = custom
            .PairAsync(kinds)
            .map_err(|e| format!("WinRT PairAsync start error: {e}"))
            .and_then(|op| wait_async_op(&op, TIMEOUT_PAIR, None, "BLE pairing"));

        let _ = custom.RemovePairingRequested(token);

        match pair_res {
            Ok(result) => {
                let status = result
                    .Status()
                    .unwrap_or(DevicePairingResultStatus::Failed);
                match status {
                    DevicePairingResultStatus::Paired => Ok(PairDeviceResult {
                        success: true,
                        pairing_state: PairingState::Paired,
                        message: format!("Paired successfully using PIN '{pin}'."),
                    }),
                    DevicePairingResultStatus::AlreadyPaired => Ok(PairDeviceResult {
                        success: true,
                        pairing_state: PairingState::Paired,
                        message: "Device is already paired with Windows.".to_string(),
                    }),
                    DevicePairingResultStatus::AuthenticationFailure
                    | DevicePairingResultStatus::ProtectionLevelCouldNotBeMet => {
                        Ok(PairDeviceResult {
                            success: false,
                            pairing_state: PairingState::StaleBond,
                            message: format!(
                                "Pairing authentication failed ({status:?}). If Di2 was paired before, \
                                 remove it in Windows Bluetooth Settings, hold the RD button until blue LED flashes, \
                                 and retry with PIN '{pin}'."
                            ),
                        })
                    }
                    other => Ok(PairDeviceResult {
                        success: false,
                        pairing_state: PairingState::NotPaired,
                        message: format!(
                            "Windows pairing returned {other:?}. Make sure the Di2 rear derailleur LED is \
                             flashing blue (pairing mode) and not connected to E-Tube or a bike computer."
                        ),
                    }),
                }
            }
            Err(e) => Ok(PairDeviceResult {
                success: false,
                pairing_state: PairingState::NotPaired,
                message: format!("WinRT pairing error: {e}"),
            }),
        }
    }

    fn get_gatt_services(
        device: &BluetoothLEDevice,
        stop_handle: Option<&BleStopHandle>,
    ) -> Result<GattServicesGuard, String> {
        let res = device
            .GetGattServicesWithCacheModeAsync(BluetoothCacheMode::Uncached)
            .map_err(|e| format!("Failed to start GATT service query: {e}"))
            .and_then(|op| wait_async_op(&op, TIMEOUT_GATT_SERVICES, stop_handle, "GATT service discovery"))
            .or_else(|first_err| {
                if stop_handle.is_some_and(BleStopHandle::is_stopped) {
                    return Err(first_err);
                }
                device
                    .GetGattServicesAsync()
                    .map_err(|e| format!("Failed to start cached GATT service query: {e}"))
                    .and_then(|op| {
                        wait_async_op(&op, TIMEOUT_GATT_SERVICES, stop_handle, "Cached GATT discovery")
                    })
            })?;

        let status = res.Status().unwrap_or(GattCommunicationStatus::Unreachable);
        if status != GattCommunicationStatus::Success {
            return Err(format!(
                "GATT service discovery failed ({status:?}). Ensure Di2 is awake, paired in Windows Bluetooth Settings, and not connected to another app."
            ));
        }

        let services_iv = res
            .Services()
            .map_err(|e| format!("Failed to read GATT services list: {e}"))?;
        let count = services_iv.Size().unwrap_or(0);
        let mut out = Vec::with_capacity(count as usize);
        for i in 0..count {
            if let Ok(svc) = services_iv.GetAt(i) {
                out.push(svc);
            }
        }
        Ok(GattServicesGuard(out))
    }

    fn get_service_characteristics(
        service: &GattDeviceService,
        stop_handle: Option<&BleStopHandle>,
    ) -> Vec<GattCharacteristic> {
        if stop_handle.is_some_and(BleStopHandle::is_stopped) {
            return Vec::new();
        }
        let res = service
            .GetCharacteristicsWithCacheModeAsync(BluetoothCacheMode::Uncached)
            .map_err(|e| format!("{e}"))
            .and_then(|op| wait_async_op(&op, TIMEOUT_GATT_CHARS, stop_handle, "GATT characteristics"))
            .or_else(|first_err| {
                if stop_handle.is_some_and(BleStopHandle::is_stopped) {
                    return Err(first_err);
                }
                service
                    .GetCharacteristicsAsync()
                    .map_err(|e| format!("{e}"))
                    .and_then(|op| {
                        wait_async_op(&op, TIMEOUT_GATT_CHARS, stop_handle, "Cached GATT characteristics")
                    })
            });

        let Ok(res) = res else {
            return Vec::new();
        };
        if res.Status().ok() != Some(GattCommunicationStatus::Success) {
            return Vec::new();
        }
        let Ok(chars) = res.Characteristics() else {
            return Vec::new();
        };
        let count = chars.Size().unwrap_or(0);
        let mut out = Vec::with_capacity(count as usize);
        for i in 0..count {
            if let Ok(ch) = chars.GetAt(i) {
                out.push(ch);
            }
        }
        out
    }

    fn read_characteristic_bytes(
        ch: &GattCharacteristic,
        stop_handle: Option<&BleStopHandle>,
    ) -> Result<Vec<u8>, String> {
        let op = ch
            .ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached)
            .map_err(|e| format!("{e}"))?;
        let res = wait_async_op(&op, TIMEOUT_GATT_READ, stop_handle, "GATT read")?;
        let status = res.Status().unwrap_or(GattCommunicationStatus::Unreachable);
        if status != GattCommunicationStatus::Success {
            return Err(format!("GATT read status: {status:?}"));
        }
        let value = res.Value().map_err(|e| format!("{e}"))?;
        ibuffer_to_vec(&value).map_err(|e| format!("{e}"))
    }

    pub fn dump_gatt_services_blocking(address_numeric: u64) -> Result<Vec<GattServiceDump>, String> {
        let _com = ComGuard::init_mta();

        let open_op = BluetoothLEDevice::FromBluetoothAddressAsync(address_numeric)
            .map_err(|e| format!("Failed to open BLE device: {e}"))?;
        let device = BleDeviceGuard(wait_async_op(
            &open_op,
            TIMEOUT_CONNECT,
            None,
            "Open BLE device for GATT dump",
        )?);

        let services = get_gatt_services(&device, None)?;
        let mut dump = Vec::with_capacity(services.len());

        for svc in services.iter() {
            let svc_uuid = svc.Uuid().map(guid_to_uuid).unwrap_or_default();
            let chars = get_service_characteristics(svc, None);
            let mut char_dumps = Vec::with_capacity(chars.len());

            for ch in chars {
                let ch_uuid = ch.Uuid().map(guid_to_uuid).unwrap_or_default();
                let handle = ch.AttributeHandle().unwrap_or(0);
                let props = ch
                    .CharacteristicProperties()
                    .unwrap_or(GattCharacteristicProperties::None);
                let prop_names = describe_properties(props);

                let (value_hex, value_ascii, read_error) =
                    if props.contains(GattCharacteristicProperties::Read) {
                        match read_characteristic_bytes(&ch, None) {
                            Ok(bytes) => (
                                Some(format_bytes_hex(&bytes)),
                                Some(format_bytes_ascii(&bytes)),
                                None,
                            ),
                            Err(err) => (None, None, Some(err)),
                        }
                    } else {
                        (None, None, None)
                    };

                char_dumps.push(GattCharacteristicDump {
                    uuid: ch_uuid,
                    handle,
                    properties: prop_names,
                    value_hex,
                    value_ascii,
                    read_error,
                });
            }

            dump.push(GattServiceDump {
                description: known_service_description(&svc_uuid),
                uuid: svc_uuid,
                characteristics: char_dumps,
            });
        }

        Ok(dump)
    }

    /// Locate the Shimano Di2 D-Fly button characteristic matching `di2_rouvy.py` priority.
    fn find_button_characteristic(
        services: &[(String, Vec<(String, GattCharacteristic)>)],
    ) -> Option<(String, GattCharacteristic)> {
        // Priority 1: inside Shimano Di2 service, exact UUID match
        for (svc_uuid, chars) in services {
            if svc_uuid.eq_ignore_ascii_case(DI2_SERVICE_UUID) {
                for (cuuid, ch) in chars {
                    if DI2_BUTTON_CHAR_UUIDS
                        .iter()
                        .any(|u| cuuid.eq_ignore_ascii_case(u))
                    {
                        return Some((cuuid.clone(), ch.clone()));
                    }
                }
                // Priority 2: inside Shimano Di2 service, prefix 00002ac2
                for (cuuid, ch) in chars {
                    if cuuid.to_lowercase().starts_with(DI2_BUTTON_CHAR_PREFIX) {
                        return Some((cuuid.clone(), ch.clone()));
                    }
                }
            }
        }

        // Priority 3: fallback across any service for 00002ac2*
        for (_, chars) in services {
            for (cuuid, ch) in chars {
                let lower = cuuid.to_lowercase();
                if DI2_BUTTON_CHAR_UUIDS
                    .iter()
                    .any(|u| lower == *u)
                    || lower.starts_with(DI2_BUTTON_CHAR_PREFIX)
                {
                    return Some((cuuid.clone(), ch.clone()));
                }
            }
        }
        None
    }

    /// Best-effort read of optional SIG Battery & Device Information characteristics.
    fn probe_optional_telemetry(
        services: &[(String, Vec<(String, GattCharacteristic)>)],
        stop_handle: Option<&BleStopHandle>,
    ) -> (Option<u8>, Option<String>, Option<String>) {
        let mut battery_percent = None;
        let mut model_number = None;
        let mut firmware_revision = None;

        for (svc_uuid, chars) in services {
            if stop_handle.is_some_and(BleStopHandle::is_stopped) {
                break;
            }
            if svc_uuid.eq_ignore_ascii_case(SIG_BATTERY_SERVICE_UUID) {
                for (cuuid, ch) in chars {
                    if cuuid.eq_ignore_ascii_case(SIG_BATTERY_LEVEL_CHAR_UUID) {
                        if let Ok(bytes) = read_characteristic_bytes(ch, stop_handle) {
                            if let Some(&pct) = bytes.first() {
                                if pct <= 100 {
                                    battery_percent = Some(pct);
                                }
                            }
                        }
                    }
                }
            } else if svc_uuid.eq_ignore_ascii_case(SIG_DEVICE_INFO_SERVICE_UUID) {
                for (cuuid, ch) in chars {
                    if cuuid.eq_ignore_ascii_case(SIG_MODEL_NUMBER_CHAR_UUID) {
                        if let Ok(bytes) = read_characteristic_bytes(ch, stop_handle) {
                            let text = String::from_utf8_lossy(&bytes)
                                .trim_matches('\0')
                                .trim()
                                .to_string();
                            if !text.is_empty() {
                                model_number = Some(text);
                            }
                        }
                    } else if cuuid.eq_ignore_ascii_case(SIG_FIRMWARE_REV_CHAR_UUID) {
                        if let Ok(bytes) = read_characteristic_bytes(ch, stop_handle) {
                            let text = String::from_utf8_lossy(&bytes)
                                .trim_matches('\0')
                                .trim()
                                .to_string();
                            if !text.is_empty() {
                                firmware_revision = Some(text);
                            }
                        }
                    }
                }
            }
        }

        (battery_percent, model_number, firmware_revision)
    }

    pub fn connect_and_listen_blocking(
        address_numeric: u64,
        fallback_name: Option<String>,
        event_tx: mpsc::UnboundedSender<BleSessionEvent>,
        stop_handle: BleStopHandle,
    ) -> Result<(), String> {
        let _com = ComGuard::init_mta();

        if stop_handle.is_stopped() {
            return Ok(());
        }

        let address_str = format_ble_address(address_numeric);

        let open_op = BluetoothLEDevice::FromBluetoothAddressAsync(address_numeric)
            .map_err(|e| format!("Failed to open BLE device {address_str}: {e}"))?;
        let device = BleDeviceGuard(wait_async_op(
            &open_op,
            TIMEOUT_CONNECT,
            Some(&stop_handle),
            &format!("Connect to Di2 {address_str}"),
        )?);

        if stop_handle.is_stopped() {
            return Ok(());
        }

        let device_name = device
            .Name()
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
            .or(fallback_name);

        let pairing_state = match device
            .DeviceInformation()
            .ok()
            .and_then(|di| di.Pairing().ok())
            .and_then(|p| p.IsPaired().ok())
        {
            Some(true) => PairingState::Paired,
            Some(false) => PairingState::NotPaired,
            None => PairingState::Unknown,
        };

        let raw_services = get_gatt_services(&device, Some(&stop_handle))?;
        if stop_handle.is_stopped() {
            return Ok(());
        }

        let mut indexed_services: Vec<(String, Vec<(String, GattCharacteristic)>)> =
            Vec::with_capacity(raw_services.len());
        for svc in raw_services.iter() {
            if stop_handle.is_stopped() {
                return Ok(());
            }
            let svc_uuid = svc.Uuid().map(guid_to_uuid).unwrap_or_default();
            let chars = get_service_characteristics(svc, Some(&stop_handle))
                .into_iter()
                .map(|c| {
                    let cuuid = c.Uuid().map(guid_to_uuid).unwrap_or_default();
                    (cuuid, c)
                })
                .collect();
            indexed_services.push((svc_uuid, chars));
        }

        let Some((char_uuid, button_char)) = find_button_characteristic(&indexed_services) else {
            tracing::warn!(
                "Connected to {address_str}, but D-Fly 00002ac2 characteristic was missing (pairing_state={pairing_state:?})."
            );
            if pairing_state == PairingState::Paired {
                return Err(format!(
                    "Connected to {address_str}, but Shimano D-Fly characteristic (00002ac2) was not found \
                     despite an existing Windows pairing (StaleBond). Click 'Pair with PIN 000000' to reset \
                     the stale Bluetooth bond, or remove Di2 in Windows Bluetooth Settings and re-pair."
                ));
            }
            let pairing_hint = if pairing_state == PairingState::NotPaired {
                " Di2 is not paired with Windows yet — pair it using PIN 000000 first."
            } else {
                " Ensure Di2 is awake and bonded in Windows Bluetooth Settings."
            };
            return Err(format!(
                "Connected to {address_str}, but Shimano D-Fly characteristic (00002ac2) was not found.{pairing_hint}"
            ));
        };

        if stop_handle.is_stopped() {
            return Ok(());
        }

        // Best-effort SIG telemetry (Battery & Device Info) — never faked
        let (battery_percent, model_number, firmware_revision) =
            probe_optional_telemetry(&indexed_services, Some(&stop_handle));

        if stop_handle.is_stopped() {
            return Ok(());
        }

        // Best-effort initial value read for immediate ChannelSnapshotPayload (Active vs 0xF0 Unmapped)
        let props = button_char
            .CharacteristicProperties()
            .unwrap_or(GattCharacteristicProperties::None);
        let initial_snapshot = if props.contains(GattCharacteristicProperties::Read) {
            read_characteristic_bytes(&button_char, Some(&stop_handle)).ok()
        } else {
            None
        };

        if stop_handle.is_stopped() {
            return Ok(());
        }

        // Gate live Packet emissions until Connected + InitialSnapshot have been sent
        // (eliminating the race where an early indication arrives before InitialSnapshot).
        let packets_ready = Arc::new(AtomicBool::new(false));
        let packets_ready_cb = Arc::clone(&packets_ready);

        // Subscribe to ValueChanged before writing CCCD so no first packet is missed
        let tx_val = event_tx.clone();
        let val_handler =
            TypedEventHandler::<GattCharacteristic, GattValueChangedEventArgs>::new(
                move |_, args| {
                    if !packets_ready_cb.load(Ordering::Acquire) {
                        return Ok(());
                    }
                    if let Some(args) = args.as_ref() {
                        if let Ok(buf) = args.CharacteristicValue() {
                            if let Ok(bytes) = ibuffer_to_vec(&buf) {
                                let _ = tx_val.send(BleSessionEvent::Packet(bytes));
                            }
                        }
                    }
                    Ok(())
                },
            );

        let val_token = button_char
            .ValueChanged(&val_handler)
            .map_err(|e| format!("Failed to attach ValueChanged handler: {e}"))?;

        // Enable BLE Indications (Shimano Di2 D-Fly 2ac2 uses Indicate; fallback to Notify if only Notify)
        let cccd_val = if props.contains(GattCharacteristicProperties::Indicate) {
            GattClientCharacteristicConfigurationDescriptorValue::Indicate
        } else if props.contains(GattCharacteristicProperties::Notify) {
            GattClientCharacteristicConfigurationDescriptorValue::Notify
        } else {
            GattClientCharacteristicConfigurationDescriptorValue::Indicate
        };

        let cccd_status = button_char
            .WriteClientCharacteristicConfigurationDescriptorAsync(cccd_val)
            .map_err(|e| format!("Failed to start D-Fly CCCD write: {e}"))
            .and_then(|op| {
                wait_async_op(&op, TIMEOUT_CCCD_ENABLE, Some(&stop_handle), "Enable D-Fly indications")
            });

        let cccd_ok = match cccd_status {
            Ok(GattCommunicationStatus::Success) => Ok(()),
            Ok(GattCommunicationStatus::AccessDenied) => Err(
                "AccessDenied enabling D-Fly indications — Windows Bluetooth bond may be missing or stale. \
                 Remove Di2 in Windows Bluetooth Settings and re-pair with PIN 000000."
                    .to_string(),
            ),
            Ok(other) => Err(format!(
                "Could not enable D-Fly indications (status={other:?}). Ensure Di2 is awake and paired."
            )),
            Err(e) => Err(e),
        };

        if let Err(err_msg) = cccd_ok {
            let _ = button_char.RemoveValueChanged(val_token);
            return Err(err_msg);
        }

        // Watch for disconnects via ConnectionStatusChanged
        let stop_on_disc = stop_handle.clone();
        let disconnect_reason: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let reason_cb = Arc::clone(&disconnect_reason);

        let conn_handler = TypedEventHandler::<BluetoothLEDevice, IInspectable>::new(
            move |sender, _| {
                if let Some(dev) = sender.as_ref() {
                    if dev.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Disconnected) {
                        if let Ok(mut guard) = reason_cb.lock() {
                            *guard = Some(
                                "Shimano Di2 disconnected (went to sleep or out of range)."
                                    .to_string(),
                            );
                        }
                        stop_on_disc.stop();
                    }
                }
                Ok(())
            },
        );
        let conn_token = device.ConnectionStatusChanged(&conn_handler).ok();

        // Immediately re-check ConnectionStatus() after registering ConnectionStatusChanged
        // to eliminate the discovery-disconnect race where a disconnect fires before registration.
        let already_disconnected =
            device.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Disconnected);
        if already_disconnected {
            if let Ok(mut guard) = disconnect_reason.lock() {
                *guard = Some(
                    "Shimano Di2 disconnected immediately after connecting.".to_string(),
                );
            }
            stop_handle.stop();
        } else if !stop_handle.is_stopped() {
            // Notify engine that we are live & listening!
            let _ = event_tx.send(BleSessionEvent::Connected(ConnectedSessionInfo {
                address: address_str,
                device_name,
                characteristic_uuid: char_uuid,
                pairing_state,
                battery_percent,
                model_number,
                firmware_revision,
            }));

            if let Some(bytes) = initial_snapshot {
                let _ = event_tx.send(BleSessionEvent::InitialSnapshot(bytes));
            }
            packets_ready.store(true, Ordering::Release);

            // Sleep with 0% CPU until either Di2 disconnects or caller stops the session
            stop_handle.wait_until_stopped();
        }

        // Graceful cleanup: disable packet forwarding, remove handlers, and disable CCCD
        // ONLY when the device is still connected (never trigger ATT timeouts after disconnect).
        packets_ready.store(false, Ordering::Release);
        if let Some(tok) = conn_token {
            let _ = device.RemoveConnectionStatusChanged(tok);
        }
        let _ = button_char.RemoveValueChanged(val_token);

        let still_connected =
            device.ConnectionStatus().ok() == Some(BluetoothConnectionStatus::Connected);
        if still_connected {
            if let Ok(op) = button_char.WriteClientCharacteristicConfigurationDescriptorAsync(
                GattClientCharacteristicConfigurationDescriptorValue::None,
            ) {
                let _ = wait_async_op(&op, TIMEOUT_CCCD_DISABLE, None, "Disable D-Fly indications");
            }
        }

        drop(raw_services);
        drop(device);

        let reason = disconnect_reason.lock().ok().and_then(|g| g.clone());
        let _ = event_tx.send(BleSessionEvent::Disconnected { reason });

        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    use tokio::sync::mpsc;

    use super::{BleSessionEvent, BleStopHandle};
    use crate::ipc_types::{BleDeviceInfo, GattServiceDump, PairDeviceResult, PairingState};

    pub fn scan_ble_devices_blocking(
        _timeout_secs: f64,
        _name_filter: Option<String>,
        _stop_handle: Option<BleStopHandle>,
    ) -> Result<Vec<BleDeviceInfo>, String> {
        Err("Windows WinRT BLE scanning is only available on Windows.".to_string())
    }

    pub fn pair_ble_device_blocking(
        _address_numeric: u64,
        _pin: String,
    ) -> Result<PairDeviceResult, String> {
        Ok(PairDeviceResult {
            success: false,
            pairing_state: PairingState::Unknown,
            message: "Windows WinRT BLE pairing is only available on Windows.".to_string(),
        })
    }

    pub fn dump_gatt_services_blocking(
        _address_numeric: u64,
    ) -> Result<Vec<GattServiceDump>, String> {
        Err("Windows WinRT GATT dump is only available on Windows.".to_string())
    }

    pub fn connect_and_listen_blocking(
        _address_numeric: u64,
        _fallback_name: Option<String>,
        _event_tx: mpsc::UnboundedSender<BleSessionEvent>,
        _stop_handle: BleStopHandle,
    ) -> Result<(), String> {
        Err("Windows WinRT BLE connection is only available on Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ble_address_roundtrip() {
        let parsed = parse_ble_address("AA:BB:CC:DD:EE:FF").unwrap();
        assert_eq!(parsed, 0xAABBCCDDEEFF);
        assert_eq!(format_ble_address(parsed), "AA:BB:CC:DD:EE:FF");

        let parsed_dash = parse_ble_address("01-23-45-67-89-ab").unwrap();
        assert_eq!(format_ble_address(parsed_dash), "01:23:45:67:89:AB");

        assert!(parse_ble_address("invalid").is_err());
        assert!(parse_ble_address("AA:BB:CC").is_err());
    }

    #[test]
    fn test_di2_matching_and_candidate_selection() {
        assert!(is_di2_match(
            Some("RD-R9250"),
            &[],
            None
        ));
        assert!(is_di2_match(
            Some("Unknown"),
            &[DI2_SERVICE_UUID.to_string()],
            None
        ));
        assert!(is_di2_match(
            Some("MyCustomBike"),
            &[],
            Some("custombike")
        ));
        assert!(!is_di2_match(Some("Apple Watch"), &[], None));

        let d1 = BleDeviceInfo {
            address: "11:22:33:44:55:66".to_string(),
            address_numeric: 0x112233445566,
            name: Some("RD-R9250".to_string()),
            rssi: Some(-55),
            is_di2_match: true,
            service_uuids: vec![],
            is_paired: Some(true),
        };
        let d2 = BleDeviceInfo {
            address: "AA:BB:CC:DD:EE:FF".to_string(),
            address_numeric: 0xAABBCCDDEEFF,
            name: Some("Shimano Di2".to_string()),
            rssi: Some(-70),
            is_di2_match: true,
            service_uuids: vec![DI2_SERVICE_UUID.to_string()],
            is_paired: Some(true),
        };
        // Exact service UUID match wins despite slightly lower RSSI
        let best = select_best_di2_candidate(&[d1, d2.clone()]).unwrap();
        assert_eq!(best.address, d2.address);
    }
}
