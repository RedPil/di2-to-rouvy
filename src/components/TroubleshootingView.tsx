import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  Bluetooth,
  Keyboard,
} from "lucide-react";
import type {
  AppConfig,
  BridgeState,
  RawPacketPayload,
} from "../types/ipc";
import { cloneConfig } from "../lib/helpers";
import BleGattTab from "./troubleshooting/BleGattTab";
import TimingAdvancedTab from "./troubleshooting/TimingAdvancedTab";
import LivePacketsTab from "./troubleshooting/LivePacketsTab";

export type TroubleshootingSubTab = "ble" | "timing" | "logs";

interface TroubleshootingViewProps {
  config: AppConfig;
  bridgeState: BridgeState;
  rawPackets: RawPacketPayload[];
  packetsPaused: boolean;
  initialSubTab?: TroubleshootingSubTab;
  onBack: () => void;
  onSaveConfig: (next: AppConfig) => void;
  onResetDefaults: () => Promise<void>;
  onTogglePacketsPaused: () => void;
  onClearPackets: () => void;
}

export default function TroubleshootingView({
  config,
  bridgeState,
  rawPackets,
  packetsPaused,
  initialSubTab = "ble",
  onBack,
  onSaveConfig,
  onResetDefaults,
  onTogglePacketsPaused,
  onClearPackets,
}: TroubleshootingViewProps) {
  const [subTab, setSubTab] = useState<TroubleshootingSubTab>(initialSubTab);

  const configRef = useRef<AppConfig>(config);
  configRef.current = config;

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const updateConfig = (mutator: (draft: AppConfig) => void) => {
    const next = cloneConfig(configRef.current);
    mutator(next);
    configRef.current = next;
    onSaveConfig(next);
  };

  return (
    <div className="flex h-full flex-col px-7 py-6">
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        {/* Sub-page Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <ArrowLeft className="h-4 w-4" />
              Settings
            </button>
            <h1 className="text-[20px] font-semibold text-[var(--text-primary)]">
              Troubleshooting &amp; Logs
            </h1>
          </div>

          <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1">
            {(
              [
                { id: "ble", label: "Bluetooth & GATT", icon: Bluetooth },
                { id: "timing", label: "Timing & Tester", icon: Keyboard },
                { id: "logs", label: "Logs & Support", icon: Activity },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubTab(tab.id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-3 text-sm font-medium transition ${
                    active
                      ? "bg-[var(--bg-card)] font-semibold text-[var(--accent)] shadow-xs"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </header>

        {/* Tab Body */}
        <div className="mt-5 flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
          {subTab === "ble" && (
            <BleGattTab
              config={config}
              bridgeState={bridgeState}
              onUpdateConfig={updateConfig}
            />
          )}

          {subTab === "timing" && (
            <TimingAdvancedTab
              config={config}
              onUpdateConfig={updateConfig}
            />
          )}

          {subTab === "logs" && (
            <LivePacketsTab
              config={config}
              rawPackets={rawPackets}
              packetsPaused={packetsPaused}
              onUpdateConfig={updateConfig}
              onResetDefaults={onResetDefaults}
              onTogglePacketsPaused={onTogglePacketsPaused}
              onClearPackets={onClearPackets}
            />
          )}
        </div>
      </div>
    </div>
  );
}
