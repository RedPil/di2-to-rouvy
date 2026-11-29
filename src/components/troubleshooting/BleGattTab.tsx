import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Radio,
} from "lucide-react";
import type {
  AppConfig,
  BleDeviceInfo,
  BridgeState,
  GattServiceDump,
} from "../../types/ipc";
import { DEFAULT_PAIRING_PIN } from "../../types/ipc";
import * as tauri from "../../lib/tauri";
import SignalBars from "../SignalBars";

interface BleGattTabProps {
  config: AppConfig;
  bridgeState: BridgeState;
  onUpdateConfig: (mutator: (draft: AppConfig) => void) => void;
}

export default function BleGattTab({
  config,
  bridgeState,
  onUpdateConfig,
}: BleGattTabProps) {
  // BLE scanner state
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<BleDeviceInfo[]>([]);
  const [showAllBle, setShowAllBle] = useState(false);
  const [pin, setPin] = useState(DEFAULT_PAIRING_PIN);
  const [busyAddr, setBusyAddr] = useState<string | null>(null);
  const [bleFeedback, setBleFeedback] = useState<{
    kind: "info" | "error";
    text: string;
  } | null>(null);

  // Local draft inputs (prevents keystroke trimming / clamping bugs!)
  const [nameFilterDraft, setNameFilterDraft] = useState(config.nameFilter ?? "");
  const [scanTimeoutDraft, setScanTimeoutDraft] = useState(
    String(config.scanTimeoutSecs)
  );
  const nameTimerRef = useRef<number | null>(null);

  // GATT inspector state
  const [dumpingGatt, setDumpingGatt] = useState(false);
  const [gattError, setGattError] = useState<string | null>(null);
  const [gattServices, setGattServices] = useState<GattServiceDump[]>([]);
  const [expandedServices, setExpandedServices] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    setNameFilterDraft(config.nameFilter ?? "");
  }, [config.nameFilter]);

  useEffect(() => {
    setScanTimeoutDraft(String(config.scanTimeoutSecs));
  }, [config.scanTimeoutSecs]);

  useEffect(() => {
    return () => {
      if (nameTimerRef.current !== null) window.clearTimeout(nameTimerRef.current);
    };
  }, []);

  const commitNameFilter = (raw: string) => {
    const normalized = raw.trim() ? raw.trim() : null;
    if (normalized === config.nameFilter) return;
    onUpdateConfig((d) => {
      d.nameFilter = normalized;
    });
  };

  const handleNameFilterChange = (val: string) => {
    setNameFilterDraft(val);
    if (nameTimerRef.current !== null) window.clearTimeout(nameTimerRef.current);
    nameTimerRef.current = window.setTimeout(() => {
      commitNameFilter(val);
    }, 300);
  };

  const commitScanTimeout = (raw: string) => {
    const parsed = Number(raw);
    const clamped = Number.isFinite(parsed)
      ? Math.max(2, Math.min(30, Math.round(parsed)))
      : 8;
    setScanTimeoutDraft(String(clamped));
    if (clamped !== config.scanTimeoutSecs) {
      onUpdateConfig((d) => {
        d.scanTimeoutSecs = clamped;
      });
    }
  };

  const handleScanBle = async () => {
    setScanning(true);
    setBleFeedback(null);
    try {
      const found = await tauri.scanBleDevices(config.scanTimeoutSecs);
      setDevices(found);
      if (found.length === 0) {
        setBleFeedback({
          kind: "info",
          text: "No Bluetooth devices found. Press a shift lever to wake Di2 and try again.",
        });
      }
    } catch (err) {
      setBleFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Bluetooth scan failed.",
      });
    } finally {
      setScanning(false);
    }
  };

  const handlePair = async (address: string) => {
    setBusyAddr(address);
    setBleFeedback(null);
    try {
      const res = await tauri.pairBleDevice(
        address,
        pin.trim() || DEFAULT_PAIRING_PIN
      );
      setBleFeedback({
        kind: res.success ? "info" : "error",
        text: res.message,
      });
      if (res.success) {
        setDevices((prev) =>
          prev.map((d) => (d.address === address ? { ...d, isPaired: true } : d))
        );
      }
    } catch (err) {
      setBleFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Pairing failed.",
      });
    } finally {
      setBusyAddr(null);
    }
  };

  const handleConnect = async (dev: BleDeviceInfo) => {
    setBusyAddr(dev.address);
    setBleFeedback(null);
    try {
      await tauri.connectBleDevice(dev.address, dev.name);
      setBleFeedback({
        kind: "info",
        text: `Connected to ${dev.name ?? dev.address}.`,
      });
    } catch (err) {
      setBleFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Connection failed.",
      });
    } finally {
      setBusyAddr(null);
    }
  };

  const handleDumpGatt = async () => {
    setDumpingGatt(true);
    setGattError(null);
    try {
      const list = await tauri.dumpGattServices();
      setGattServices(list);
      const expandAll: Record<string, boolean> = {};
      for (const svc of list) expandAll[svc.uuid] = true;
      setExpandedServices(expandAll);
    } catch (err) {
      setGattError(
        err instanceof Error ? err.message : "Could not read GATT services."
      );
    } finally {
      setDumpingGatt(false);
    }
  };

  const visibleDevices = (showAllBle
    ? devices
    : devices.filter((d) => d.isDi2Match)
  ).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));

  return (
    <div className="space-y-6 pb-4">
      {/* BLE Scanner */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Bluetooth Device Scanner
            </h2>
            <p className="text-[13px] text-[var(--text-muted)]">
              Wake Di2 by clicking a lever, then scan and pair with PIN 000000.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleScanBle()}
              disabled={scanning}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              {scanning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Radio className="h-4 w-4" />
              )}
              {scanning ? "Scanning..." : "Scan BLE"}
            </button>
            <button
              type="button"
              onClick={() => void tauri.openBluetoothSettings().catch(() => {})}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              Windows BT Settings
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[var(--border-subtle)] pt-4">
          <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            Pairing PIN:
            <input
              type="text"
              value={pin}
              maxLength={12}
              onChange={(e) => setPin(e.target.value)}
              className="min-h-[40px] w-28 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 font-mono text-sm text-[var(--text-primary)]"
            />
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={showAllBle}
              onChange={(e) => setShowAllBle(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Show all nearby Bluetooth devices
          </label>
        </div>

        {bleFeedback && (
          <p
            className={`mt-3 rounded-lg px-3.5 py-2.5 text-sm ${
              bleFeedback.kind === "error"
                ? "bg-[var(--status-error-bg)] text-[var(--status-error-text)]"
                : "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
            }`}
          >
            {bleFeedback.text}
          </p>
        )}

        {visibleDevices.length > 0 && (
          <div className="mt-4 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
            {visibleDevices.map((dev) => {
              const busy = busyAddr === dev.address;
              return (
                <div
                  key={dev.address}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {dev.name ?? "Unnamed Device"}
                      {dev.isPaired && (
                        <span className="ml-2 rounded-md bg-[var(--status-connected-bg)] px-2 py-0.5 text-[13px] font-medium text-[var(--status-connected-text)]">
                          Paired
                        </span>
                      )}
                    </p>
                    <div className="mt-1 flex items-center gap-3">
                      <span className="font-mono text-[13px] text-[var(--text-muted)]">
                        {dev.address}
                      </span>
                      <SignalBars rssi={dev.rssi} />
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handlePair(dev.address)}
                      className="min-h-[40px] rounded-lg border border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                    >
                      {busy ? "Working..." : "Pair"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConnect(dev)}
                      className="min-h-[40px] rounded-lg bg-[var(--accent)] px-3.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      Connect
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Connection Filters */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Discovery &amp; Pinned Device
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-[var(--text-primary)]">
            Device Name Filter
            <input
              type="text"
              value={nameFilterDraft}
              onChange={(e) => handleNameFilterChange(e.target.value)}
              onBlur={() => commitNameFilter(nameFilterDraft)}
              placeholder="Optional (e.g. Shimano EW-WU111)"
              className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-sm font-normal text-[var(--text-primary)]"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-sm font-medium text-[var(--text-primary)]">
            Scan Timeout (seconds, 2-30)
            <input
              type="number"
              min={2}
              max={30}
              value={scanTimeoutDraft}
              onChange={(e) => setScanTimeoutDraft(e.target.value)}
              onBlur={() => commitScanTimeout(scanTimeoutDraft)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitScanTimeout(scanTimeoutDraft);
                }
              }}
              className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 font-mono text-sm font-normal text-[var(--text-primary)]"
            />
          </label>
        </div>

        {config.pinnedAddress && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4 text-sm">
            <span className="text-[var(--text-secondary)]">
              Pinned bike:{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {config.pinnedDeviceName ?? config.pinnedAddress}
              </strong>{" "}
              <span className="font-mono text-[13px] text-[var(--text-muted)]">
                ({config.pinnedAddress})
              </span>
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateConfig((d) => {
                  d.pinnedAddress = null;
                  d.pinnedDeviceName = null;
                })
              }
              className="min-h-[36px] rounded-lg border border-[var(--border-strong)] px-3 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              Clear Pinned Bike
            </button>
          </div>
        )}

        {bridgeState.connection.lastScanRssi != null && (
          <div className="mt-3 flex items-center gap-3 text-[13px] text-[var(--text-muted)]">
            <span>Last scan signal:</span>
            <SignalBars rssi={bridgeState.connection.lastScanRssi} />
            {bridgeState.connection.firmwareRevision && (
              <span>
                · Firmware {bridgeState.connection.firmwareRevision}
              </span>
            )}
          </div>
        )}
      </section>

      {/* GATT Inspector */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              GATT Service Inspector
            </h2>
            <p className="text-[13px] text-[var(--text-muted)]">
              Inspect Di2 services and button characteristic (2ac2) on the
              connected bike.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDumpGatt()}
            disabled={dumpingGatt}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--border-subtle)] disabled:opacity-60"
          >
            {dumpingGatt && <Loader2 className="h-4 w-4 animate-spin" />}
            Inspect GATT
          </button>
        </div>

        {gattError && (
          <p className="mt-3 rounded-lg bg-[var(--status-error-bg)] px-3.5 py-2.5 text-sm text-[var(--status-error-text)]">
            {gattError}
          </p>
        )}

        {gattServices.length > 0 && (
          <div className="mt-4 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
            {gattServices.map((svc) => {
              const open = Boolean(expandedServices[svc.uuid]);
              return (
                <div key={svc.uuid} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedServices((prev) => ({
                        ...prev,
                        [svc.uuid]: !prev[svc.uuid],
                      }))
                    }
                    className="flex w-full items-center gap-2 text-left text-sm font-semibold text-[var(--text-primary)]"
                  >
                    {open ? (
                      <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
                    )}
                    <span>{svc.description ?? "GATT Service"}</span>
                    <span className="font-mono text-[13px] font-normal text-[var(--text-muted)]">
                      {svc.uuid}
                    </span>
                  </button>

                  {open && (
                    <div className="mt-2 space-y-2 pl-6">
                      {svc.characteristics.map((ch) => (
                        <div
                          key={`${ch.uuid}-${ch.handle}`}
                          className="rounded-lg bg-[var(--bg-elevated)] px-3 py-2 font-mono text-[13px] text-[var(--text-secondary)]"
                        >
                          <div className="font-semibold text-[var(--text-primary)]">
                            {ch.uuid}
                          </div>
                          <div className="mt-0.5 text-[var(--text-muted)]">
                            Properties: {ch.properties.join(", ")}
                            {ch.valueHex ? ` · Hex: ${ch.valueHex}` : ""}
                            {ch.readError
                              ? ` · Read error: ${ch.readError}`
                              : ""}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
