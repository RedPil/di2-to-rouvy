import { useMemo, useState } from "react";
import { Bluetooth, CheckCircle2, Loader2, Radio } from "lucide-react";
import type {
  BleDeviceInfo,
  BridgeState,
  PairDeviceResult,
  ShiftProfile,
} from "../../types/ipc";
import { DEFAULT_PAIRING_PIN } from "../../types/ipc";
import * as tauri from "../../lib/tauri";
import { profileUsesMainPaddles } from "../../lib/helpers";
import SignalBars from "../SignalBars";

export type GroupsetId = "dura-ace-ultegra" | "grx" | "105-di2";

interface StepConnectDi2Props {
  groupset: GroupsetId;
  activeProfile: ShiftProfile;
  bridgeState: BridgeState;
  scanTimeoutSecs: number;
  etubeClosed: boolean;
  outdoorAck: boolean;
  onSelectGroupset: (id: GroupsetId) => void;
  onChangeEtubeClosed: (checked: boolean) => void;
  onChangeOutdoorAck: (checked: boolean) => void;
}

export default function StepConnectDi2({
  groupset,
  activeProfile,
  bridgeState,
  scanTimeoutSecs,
  etubeClosed,
  outdoorAck,
  onSelectGroupset,
  onChangeEtubeClosed,
  onChangeOutdoorAck,
}: StepConnectDi2Props) {
  const [pin, setPin] = useState(DEFAULT_PAIRING_PIN);
  const [scanning, setScanning] = useState(false);
  const [showAllBle, setShowAllBle] = useState(false);
  const [devices, setDevices] = useState<BleDeviceInfo[]>([]);
  const [busyAddr, setBusyAddr] = useState<string | null>(null);
  const [pairFeedback, setPairFeedback] = useState<PairDeviceResult | null>(
    null
  );
  const [bleError, setBleError] = useState<string | null>(null);

  const visibleDevices = useMemo(() => {
    const sorted = [...devices].sort((a, b) => {
      if (a.isDi2Match !== b.isDi2Match) return a.isDi2Match ? -1 : 1;
      return (b.rssi ?? -999) - (a.rssi ?? -999);
    });
    return showAllBle ? sorted : sorted.filter((d) => d.isDi2Match);
  }, [devices, showAllBle]);

  const needsOutdoorAck =
    groupset === "105-di2" || profileUsesMainPaddles(activeProfile);
  const isConnected = bridgeState.status === "connected";

  const handleScanBle = async () => {
    setScanning(true);
    setPairFeedback(null);
    setBleError(null);
    try {
      const found = await tauri.scanBleDevices(scanTimeoutSecs);
      setDevices(found);
      if (found.length === 0) {
        setBleError(
          "No Bluetooth devices found. Click a shift lever on your bike to wake Di2 and scan again."
        );
      }
    } catch (err) {
      setBleError(
        err instanceof Error ? err.message : "Bluetooth scan failed."
      );
    } finally {
      setScanning(false);
    }
  };

  const handlePairDevice = async (address: string) => {
    setBusyAddr(address);
    setPairFeedback(null);
    setBleError(null);
    try {
      const res = await tauri.pairBleDevice(
        address,
        pin.trim() || DEFAULT_PAIRING_PIN
      );
      setPairFeedback(res);
      if (res.success) {
        setDevices((prev) =>
          prev.map((d) =>
            d.address === address ? { ...d, isPaired: true } : d
          )
        );
      }
    } catch (err) {
      setBleError(err instanceof Error ? err.message : "Pairing failed.");
    } finally {
      setBusyAddr(null);
    }
  };

  const handleConnectDevice = async (dev: BleDeviceInfo) => {
    setBusyAddr(dev.address);
    setBleError(null);
    try {
      await tauri.connectBleDevice(dev.address, dev.name);
    } catch (err) {
      setBleError(
        err instanceof Error ? err.message : "Could not connect to Di2."
      );
    } finally {
      setBusyAddr(null);
    }
  };

  return (
    <>
      <div>
        <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
          Choose your shifters &amp; connect Di2
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Select your Shimano Di2 shifters, confirm Shimano E-Tube is closed on
          your phone, and connect your bike over Bluetooth.
        </p>
      </div>

      {/* Groupset Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(
          [
            {
              id: "dura-ace-ultegra" as const,
              title: "Dura-Ace / Ultegra Di2",
              desc: "Uses the hidden top hood buttons (A). Keeps outdoor shifting unchanged.",
            },
            {
              id: "grx" as const,
              title: "GRX Di2",
              desc: "Uses the inner thumb hood buttons. Keeps outdoor shifting unchanged.",
            },
            {
              id: "105-di2" as const,
              title: "105 Di2 (ST-R7170)",
              desc: "No top hood buttons — uses Main Paddles (Indoor) assigned to D-Fly in E-Tube.",
            },
          ] as const
        ).map((g) => {
          const selected = groupset === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => onSelectGroupset(g.id)}
              className={`flex flex-col rounded-xl border p-4 text-left transition ${
                selected
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]"
              }`}
            >
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {g.title}
              </span>
              <span className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {g.desc}
              </span>
            </button>
          );
        })}
      </div>

      {/* Required Pre-flight Checkboxes */}
      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
        <label className="flex cursor-pointer items-start gap-3 text-sm text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={etubeClosed}
            onChange={(e) => onChangeEtubeClosed(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
          <span>
            I have assigned D-Fly channels in Shimano E-Tube and{" "}
            <strong className="font-semibold">
              closed the E-Tube app on my phone
            </strong>{" "}
            (Di2 allows one Bluetooth connection at a time).
          </span>
        </label>

        {needsOutdoorAck && (
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] p-3 text-sm text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={outdoorAck}
              onChange={(e) => onChangeOutdoorAck(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--status-warning)]"
            />
            <span>
              I understand that{" "}
              <strong className="font-semibold">Main Paddles (Indoor)</strong>{" "}
              mode disables physical shifting on those paddles until I restore
              them in E-Tube before riding outdoors.
            </span>
          </label>
        )}
      </div>

      {/* Inline Bluetooth Scan & Connect */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Connect your Di2 bike
            </h3>
            {isConnected ? (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm font-medium text-[var(--status-connected-text)]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-connected)]" />
                Connected to{" "}
                {bridgeState.connection.deviceName ?? "Shimano Di2"}
              </p>
            ) : (
              <p className="text-[13px] text-[var(--text-muted)]">
                Click any shift lever on your bike to wake Bluetooth, then scan.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleScanBle()}
              disabled={scanning}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60 ${
                isConnected
                  ? "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-canvas)]"
                  : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
              }`}
            >
              {scanning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Radio className="h-4 w-4" />
              )}
              {scanning
                ? "Scanning..."
                : isConnected
                  ? "Scan Again"
                  : "Scan for Di2"}
            </button>
            <button
              type="button"
              onClick={() => void tauri.openBluetoothSettings().catch(() => {})}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <Bluetooth className="h-4 w-4" />
              Windows Bluetooth
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-[var(--border-subtle)] pt-3">
          <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            Pairing PIN:
            <input
              type="text"
              value={pin}
              maxLength={12}
              onChange={(e) => setPin(e.target.value)}
              className="min-h-[38px] w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 font-mono text-sm text-[var(--text-primary)]"
            />
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={showAllBle}
              onChange={(e) => setShowAllBle(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Show all Bluetooth devices
          </label>
        </div>

        {pairFeedback && (
          <p
            className={`mt-3 rounded-lg px-3.5 py-2.5 text-sm ${
              pairFeedback.success
                ? "bg-[var(--status-connected-bg)] text-[var(--status-connected-text)]"
                : "bg-[var(--status-warning-bg)] text-[var(--status-warning-text)]"
            }`}
          >
            {pairFeedback.message}
          </p>
        )}

        {bleError && (
          <p className="mt-3 rounded-lg bg-[var(--status-error-bg)] px-3.5 py-2.5 text-sm text-[var(--status-error-text)]">
            {bleError}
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
                  <div>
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
                    {!dev.isPaired && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePairDevice(dev.address)}
                        className="min-h-[40px] rounded-lg border border-[var(--border-strong)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                      >
                        Pair
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConnectDevice(dev)}
                      className="min-h-[40px] rounded-lg bg-[var(--accent)] px-3.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      {busy ? "Connecting..." : "Connect"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
