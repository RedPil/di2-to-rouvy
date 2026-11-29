import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FlaskConical,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  AppConfig,
  RawPacketPayload,
  SelfTestReport,
} from "../../types/ipc";
import * as tauri from "../../lib/tauri";
import { formatTime } from "../../lib/helpers";

interface LivePacketsTabProps {
  config: AppConfig;
  rawPackets: RawPacketPayload[];
  packetsPaused: boolean;
  onUpdateConfig: (mutator: (draft: AppConfig) => void) => void;
  onResetDefaults: () => Promise<void>;
  onTogglePacketsPaused: () => void;
  onClearPackets: () => void;
}

export default function LivePacketsTab({
  config,
  rawPackets,
  packetsPaused,
  onUpdateConfig,
  onResetDefaults,
  onTogglePacketsPaused,
  onClearPackets,
}: LivePacketsTabProps) {
  const [runningSelfTest, setRunningSelfTest] = useState(false);
  const [selfTestError, setSelfTestError] = useState<string | null>(null);
  const [selfTestReport, setSelfTestReport] = useState<SelfTestReport | null>(
    null
  );
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [bundleMsg, setBundleMsg] = useState<string | null>(null);
  const [copiedPackets, setCopiedPackets] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleRunSelfTest = async () => {
    setRunningSelfTest(true);
    setSelfTestError(null);
    try {
      const report = await tauri.runSelfTest();
      setSelfTestReport(report);
    } catch (err) {
      setSelfTestError(
        err instanceof Error ? err.message : "Self-test failed."
      );
    } finally {
      setRunningSelfTest(false);
    }
  };

  const handleCopyDiagnosticBundle = async () => {
    setBundleMsg(null);
    try {
      const bundle = await tauri.exportDiagnosticBundle();
      const text = JSON.stringify(bundle, null, 2);
      try {
        await navigator.clipboard.writeText(text);
        setCopiedBundle(true);
        window.setTimeout(() => setCopiedBundle(false), 2000);
      } catch {
        // Fallback: trigger JSON file download if clipboard is blocked
        const blob = new Blob([text], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "di2-rouvy-diagnostics.json";
        a.click();
        URL.revokeObjectURL(url);
        setBundleMsg("Downloaded di2-rouvy-diagnostics.json");
      }
    } catch (err) {
      setBundleMsg(
        err instanceof Error ? err.message : "Failed to build diagnostic report."
      );
    }
  };

  const handleCopyPackets = async () => {
    const lines = rawPackets
      .map(
        (p) =>
          `${formatTime(p.timestampMs, true)} ${p.direction.toUpperCase()} ${p.formatted}`
      )
      .join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedPackets(true);
      window.setTimeout(() => setCopiedPackets(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await onResetDefaults();
      setConfirmResetOpen(false);
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 pb-4">
        {/* Self-Test & Support Bundle */}
        <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Diagnostics &amp; Support Report
              </h2>
              <p className="text-[13px] text-[var(--text-muted)]">
                Run built-in checks or copy a support report for
                troubleshooting.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRunSelfTest()}
                disabled={runningSelfTest}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--border-subtle)] disabled:opacity-60"
              >
                {runningSelfTest ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FlaskConical className="h-4 w-4" />
                )}
                Run Self-Test
              </button>
              <button
                type="button"
                onClick={() => void handleCopyDiagnosticBundle()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-3.5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
              >
                {copiedBundle ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copiedBundle ? "Copied Report" : "Copy Diagnostic Report"}
              </button>
            </div>
          </div>

          {bundleMsg && (
            <p className="mt-3 text-sm text-[var(--text-secondary)]">
              {bundleMsg}
            </p>
          )}

          {selfTestError && (
            <p className="mt-3 rounded-lg bg-[var(--status-error-bg)] px-3.5 py-2.5 text-sm text-[var(--status-error-text)]">
              {selfTestError}
            </p>
          )}

          {selfTestReport && (
            <ul className="mt-4 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
              {selfTestReport.checks.map((chk) => (
                <li
                  key={chk.name}
                  className="flex items-start gap-2.5 px-4 py-2.5 text-sm"
                >
                  {chk.passed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-connected)]" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-error)]" />
                  )}
                  <div>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {chk.name}:
                    </span>{" "}
                    <span className="text-[var(--text-secondary)]">
                      {chk.detail}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Live Raw Packet Log */}
        <section className="flex min-h-[220px] flex-1 flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Raw Packet Log ({rawPackets.length})
              </h2>
              <label className="mt-1 flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={config.debugPacketStream}
                  onChange={(e) =>
                    onUpdateConfig((d) => {
                      d.debugPacketStream = e.target.checked;
                    })
                  }
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Capture live Bluetooth and keyboard packets
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onTogglePacketsPaused}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                {packetsPaused ? (
                  <Play className="h-3.5 w-3.5" />
                ) : (
                  <Pause className="h-3.5 w-3.5" />
                )}
                {packetsPaused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                onClick={() => void handleCopyPackets()}
                disabled={rawPackets.length === 0}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                <Copy className="h-3.5 w-3.5" />
                {copiedPackets ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={onClearPackets}
                disabled={rawPackets.length === 0}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[13px]">
            {rawPackets.length === 0 ? (
              <p className="text-[var(--text-muted)]">
                No packets recorded yet. Enable capture above and press a Di2
                button.
              </p>
            ) : (
              <ul className="space-y-1">
                {rawPackets.map((pkt, idx) => (
                  <li
                    key={`${pkt.timestampMs}-${pkt.direction}-${idx}`}
                    className="flex items-baseline gap-2.5"
                  >
                    <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                      {formatTime(pkt.timestampMs, true)}
                    </span>
                    <span
                      className={`shrink-0 font-semibold ${
                        pkt.direction === "rx"
                          ? "text-[var(--accent)]"
                          : "text-[var(--status-connected)]"
                      }`}
                    >
                      {pkt.direction.toUpperCase()}
                    </span>
                    <span className="break-all text-[var(--text-primary)]">
                      {pkt.formatted}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Reset to Defaults with Explicit Confirmation */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--status-error-border)] bg-[var(--status-error-bg)] p-5">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Reset All Settings to Defaults
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)]">
              Restores built-in profiles and default timing settings. Custom
              profiles and pinned bikes will be cleared.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--status-error)] bg-[var(--bg-card)] px-4 text-sm font-semibold text-[var(--status-error)] hover:bg-[var(--status-error)] hover:text-white"
          >
            <RotateCcw className="h-4 w-4" />
            Reset to Defaults
          </button>
        </section>
      </div>

      {/* Explicit Reset Confirmation Dialog */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-confirm-title"
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[var(--status-error)]" />
              <div>
                <h3
                  id="reset-confirm-title"
                  className="text-lg font-semibold text-[var(--text-primary)]"
                >
                  Reset all settings?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                  This clears all custom button profiles, pinned bike settings,
                  and timing preferences. This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                disabled={resetting}
                className="min-h-[40px] rounded-lg border border-[var(--border-strong)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReset()}
                disabled={resetting}
                className="min-h-[40px] rounded-lg bg-[var(--status-error)] px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
              >
                {resetting ? "Resetting..." : "Yes, Reset Defaults"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
