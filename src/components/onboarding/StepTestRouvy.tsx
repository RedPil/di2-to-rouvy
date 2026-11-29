import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type {
  BridgeState,
  ShiftEventPayload,
  TestShiftResult,
} from "../../types/ipc";
import * as tauri from "../../lib/tauri";
import { formatKeycap } from "../../lib/helpers";
import type { SequencedShiftEvent } from "../RideView";

interface StepTestRouvyProps {
  bridgeState: BridgeState;
  latestShift: SequencedShiftEvent | null;
  echoActive: boolean;
  onChangeEchoActive: (enabled: boolean) => void;
}

export default function StepTestRouvy({
  bridgeState,
  latestShift,
  echoActive,
  onChangeEchoActive,
}: StepTestRouvyProps) {
  const [showRunNormalGuide, setShowRunNormalGuide] = useState(false);
  const [echoPulse, setEchoPulse] = useState<{
    shift: ShiftEventPayload;
    seq: number;
  } | null>(null);
  const baselineShiftSeqRef = useRef<number>(latestShift?.seq ?? 0);
  const [testCountdown, setTestCountdown] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<TestShiftResult | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const testIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    if (echoActive) {
      baselineShiftSeqRef.current = latestShift?.seq ?? 0;
    }
  }, [echoActive]);

  // Auto-close Run ROUVY Normally guide once permission mismatch resolves
  useEffect(() => {
    if (!bridgeState.targetHealth.uipiMismatch && showRunNormalGuide) {
      setShowRunNormalGuide(false);
    }
  }, [bridgeState.targetHealth.uipiMismatch, showRunNormalGuide]);

  // Poll ROUVY window health while on Step 3
  useEffect(() => {
    void tauri.getTargetWindowHealth().catch(() => {});
    const timer = window.setInterval(() => {
      void tauri.getTargetWindowHealth().catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  // Clear countdown interval on unmount
  useEffect(() => {
    return () => {
      if (testIntervalRef.current !== null) {
        window.clearInterval(testIntervalRef.current);
      }
    };
  }, []);

  // Animate Local Test Pad pulses
  useEffect(() => {
    if (!echoActive || !latestShift) return;
    if (latestShift.seq <= baselineShiftSeqRef.current) return;
    baselineShiftSeqRef.current = latestShift.seq;
    setEchoPulse({ shift: latestShift.event, seq: latestShift.seq });
  }, [echoActive, latestShift]);

  const handleRunLiveRouvyTest = async () => {
    if (testCountdown !== null) return;
    setTestResult(null);
    onChangeEchoActive(false);
    await tauri.setEchoOnlyMode(false).catch(() => {});
    setTestCountdown(3);

    testIntervalRef.current = window.setInterval(() => {
      setTestCountdown((c) => (c !== null && c > 1 ? c - 1 : c));
    }, 1000);

    try {
      const res = await tauri.runTestShift(3, false);
      setTestResult(res);
    } catch (err) {
      setTestResult({
        success: false,
        targetWindowTitle: null,
        targetProcessName: null,
        uipiBlocked: false,
        message: err instanceof Error ? err.message : "Test shift failed.",
      });
    } finally {
      if (testIntervalRef.current !== null) {
        window.clearInterval(testIntervalRef.current);
        testIntervalRef.current = null;
      }
      setTestCountdown(null);
    }
  };

  const handleRelaunchAsAdmin = async () => {
    setAdminError(null);
    try {
      await tauri.relaunchAsAdmin();
    } catch (err) {
      setAdminError(
        err instanceof Error
          ? err.message
          : "Administrator relaunch was cancelled or failed."
      );
    }
  };

  return (
    <>
      <div>
        <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
          Test shifting in ROUVY
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Verify permissions, test your buttons safely here, then send a live
          shift into ROUVY.
        </p>
      </div>

      {/* ROUVY & Admin Check */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {bridgeState.targetHealth.uipiMismatch ? (
              <ShieldAlert className="h-5 w-5 text-[var(--status-error)]" />
            ) : (
              <CheckCircle2 className="h-5 w-5 text-[var(--status-connected)]" />
            )}
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {bridgeState.targetHealth.uipiMismatch
                  ? "ROUVY is running as Administrator"
                  : bridgeState.targetHealth.rouvyRunning
                    ? "ROUVY detected — permissions match"
                    : "Open ROUVY to test live shifting"}
              </p>
              <p className="text-[13px] text-[var(--text-muted)]">
                {bridgeState.targetHealth.uipiMismatch
                  ? "Windows blocks keyboard shifting until both apps run at the same permission level."
                  : "Make sure Virtual Shifting is enabled inside ROUVY Settings."}
              </p>
            </div>
          </div>

          {bridgeState.targetHealth.uipiMismatch && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRelaunchAsAdmin()}
                className="min-h-[40px] rounded-lg bg-[var(--status-error)] px-3.5 text-sm font-semibold text-white hover:opacity-95"
              >
                Relaunch as Admin
              </button>
              <button
                type="button"
                onClick={() => setShowRunNormalGuide((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                Run Normally
                {showRunNormalGuide ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            </div>
          )}
        </div>

        {adminError && (
          <p className="mt-3 rounded-lg bg-[var(--status-error-bg)] px-3 py-2 text-sm text-[var(--status-error-text)]">
            {adminError}
          </p>
        )}

        {showRunNormalGuide && (
          <ol className="mt-3 list-decimal space-y-1 border-t border-[var(--border-subtle)] pt-3 pl-5 text-sm text-[var(--text-secondary)]">
            <li>Close ROUVY completely.</li>
            <li>
              Right-click the ROUVY shortcut, open Properties, then open the
              Compatibility tab.
            </li>
            <li>
              Uncheck &ldquo;Run this program as an administrator&rdquo; and
              relaunch ROUVY.
            </li>
          </ol>
        )}
      </div>

      {/* Safe Local Test Pad */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Test buttons here (won&apos;t type into other apps)
            </h3>
            <p className="text-[13px] text-[var(--text-muted)]">
              Click any button on your bike to confirm it registers.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={echoActive}
              onChange={(e) => onChangeEchoActive(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            Local test mode
          </label>
        </div>

        <div className="mt-4 flex min-h-[76px] items-center justify-center rounded-lg bg-[var(--bg-elevated)] px-4 py-3 text-center">
          {echoPulse ? (
            <div key={echoPulse.seq}>
              <p className="text-xl font-bold text-[var(--text-primary)]">
                {echoPulse.shift.direction === "down"
                  ? `Shift Down -${echoPulse.shift.steps}`
                  : echoPulse.shift.direction === "up"
                    ? `Shift Up +${echoPulse.shift.steps}`
                    : `Key ${formatKeycap(echoPulse.shift.keyName)}`}
              </p>
              <p className="text-[13px] text-[var(--text-secondary)]">
                {echoPulse.shift.label}
              </p>
            </div>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">
              Press a button on your bike to see it light up here.
            </p>
          )}
        </div>
      </div>

      {/* 3-Second Live ROUVY Shift Test */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              Live ROUVY Shift Test
            </h3>
            <p className="text-[13px] text-[var(--text-muted)]">
              Click the button, then switch to ROUVY within 3 seconds to watch
              your virtual gear change.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunLiveRouvyTest()}
            disabled={testCountdown !== null}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            <Play className="h-4 w-4" />
            {testCountdown !== null
              ? `Switch to ROUVY (${testCountdown}s)...`
              : "Send Test Shift (3s)"}
          </button>
        </div>

        {testResult && (
          <div
            className={`mt-3 flex items-center gap-2 rounded-lg px-3.5 py-2.5 text-sm ${
              testResult.success
                ? "bg-[var(--status-connected-bg)] text-[var(--status-connected-text)]"
                : "bg-[var(--status-error-bg)] text-[var(--status-error-text)]"
            }`}
          >
            {testResult.success ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-connected)]" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0 text-[var(--status-error)]" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}
      </div>
    </>
  );
}
