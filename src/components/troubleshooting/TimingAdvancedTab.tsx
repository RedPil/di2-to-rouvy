import { useEffect, useRef, useState } from "react";
import type { AppConfig, PressType } from "../../types/ipc";
import * as tauri from "../../lib/tauri";

interface TimingAdvancedTabProps {
  config: AppConfig;
  onUpdateConfig: (mutator: (draft: AppConfig) => void) => void;
}

export default function TimingAdvancedTab({
  config,
  onUpdateConfig,
}: TimingAdvancedTabProps) {
  const [holdMsDraft, setHoldMsDraft] = useState(config.holdMs);
  const [gapMsDraft, setGapMsDraft] = useState(config.gapMs);
  const [simFeedback, setSimFeedback] = useState<string | null>(null);

  const holdTimerRef = useRef<number | null>(null);
  const gapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setHoldMsDraft(config.holdMs);
  }, [config.holdMs]);

  useEffect(() => {
    setGapMsDraft(config.gapMs);
  }, [config.gapMs]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      if (gapTimerRef.current !== null) window.clearTimeout(gapTimerRef.current);
    };
  }, []);

  const handleHoldMsChange = (val: number) => {
    setHoldMsDraft(val);
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
    holdTimerRef.current = window.setTimeout(() => {
      onUpdateConfig((d) => {
        d.holdMs = val;
      });
    }, 200);
  };

  const handleGapMsChange = (val: number) => {
    setGapMsDraft(val);
    if (gapTimerRef.current !== null) window.clearTimeout(gapTimerRef.current);
    gapTimerRef.current = window.setTimeout(() => {
      onUpdateConfig((d) => {
        d.gapMs = val;
      });
    }, 200);
  };

  const handleSimulate = async (channel: number, pressType: PressType) => {
    try {
      const ev = await tauri.simulateButtonEvent(channel, pressType);
      setSimFeedback(
        ev.dispatched
          ? `Sent ${ev.label} (${ev.keyName || "no key"})`
          : `Simulated ${ev.label} (${ev.suppressedReason ?? "suppressed"})`
      );
    } catch (err) {
      setSimFeedback(
        err instanceof Error ? err.message : "Simulation failed."
      );
    }
  };

  return (
    <div className="space-y-6 pb-4">
      {/* Key Press Timing */}
      <section className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5">
        <div className="py-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="hold-ms-slider"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              Key Hold Duration
            </label>
            <span className="font-mono text-sm font-semibold tabular-nums text-[var(--accent)]">
              {holdMsDraft} ms
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
            How long each virtual key stays held down so ROUVY reliably reads
            the shift.
          </p>
          <input
            id="hold-ms-slider"
            type="range"
            min={15}
            max={120}
            step={5}
            value={holdMsDraft}
            onChange={(e) => handleHoldMsChange(Number(e.target.value))}
            className="mt-3 w-full accent-[var(--accent)]"
          />
        </div>

        <div className="py-4">
          <div className="flex items-center justify-between">
            <label
              htmlFor="gap-ms-slider"
              className="text-sm font-semibold text-[var(--text-primary)]"
            >
              Multi-Shift Gap
            </label>
            <span className="font-mono text-sm font-semibold tabular-nums text-[var(--accent)]">
              {gapMsDraft} ms
            </span>
          </div>
          <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
            Delay between repeated clicks when double or long press shifts
            multiple gears.
          </p>
          <input
            id="gap-ms-slider"
            type="range"
            min={15}
            max={120}
            step={5}
            value={gapMsDraft}
            onChange={(e) => handleGapMsChange(Number(e.target.value))}
            className="mt-3 w-full accent-[var(--accent)]"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Hardware Scancode Mode
            </p>
            <p className="text-[13px] text-[var(--text-muted)]">
              Send physical keyboard scan codes instead of virtual key codes.
              Helpful on some non-US keyboard layouts.
            </p>
          </div>
          <input
            type="checkbox"
            checked={config.useScancodeMode}
            onChange={(e) =>
              onUpdateConfig((d) => {
                d.useScancodeMode = e.target.checked;
              })
            }
            className="h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-4 py-4">
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Legacy Di2 Firmware Compatibility
            </p>
            <p className="text-[13px] text-[var(--text-muted)]">
              Enable only if an older EW-WU111 firmware repeats button clicks
              without sending a release frame between presses.
            </p>
          </div>
          <input
            type="checkbox"
            checked={config.repeatOnSameState}
            onChange={(e) =>
              onUpdateConfig((d) => {
                d.repeatOnSameState = e.target.checked;
              })
            }
            className="h-5 w-5 shrink-0 accent-[var(--accent)]"
          />
        </label>
      </section>

      {/* Simulate Button Click Tester */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
        <h2 className="text-base font-semibold text-[var(--text-primary)]">
          Simulate Button Click
        </h2>
        <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
          Trigger synthetic Di2 channel presses to test button mappings without
          waking your bike.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[1, 2, 3, 4].map((ch) => (
            <div
              key={ch}
              className="flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)] px-3.5 py-2.5"
            >
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                Channel {ch}
              </span>
              <div className="flex items-center gap-1.5">
                {(["short", "double", "long"] as const).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => void handleSimulate(ch, pt)}
                    className="min-h-[34px] rounded-md border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-[13px] font-medium capitalize text-[var(--text-primary)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                  >
                    {pt}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {simFeedback && (
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            {simFeedback}
          </p>
        )}
      </section>
    </div>
  );
}
