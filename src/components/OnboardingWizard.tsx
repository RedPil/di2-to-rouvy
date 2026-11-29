import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import type { AppConfig, BridgeState, ShiftProfile } from "../types/ipc";
import * as tauri from "../lib/tauri";
import {
  assignChannelPositionInProfile,
  cloneConfig,
  profileUsesMainPaddles,
} from "../lib/helpers";
import type { SequencedButtonEvent } from "./HandlebarMapper";
import type { SequencedShiftEvent } from "./RideView";
import StepConnectDi2, { type GroupsetId } from "./onboarding/StepConnectDi2";
import StepTapButtons, { type CaptureStage } from "./onboarding/StepTapButtons";
import StepTestRouvy from "./onboarding/StepTestRouvy";

interface OnboardingWizardProps {
  config: AppConfig;
  bridgeState: BridgeState;
  activeProfile: ShiftProfile;
  latestButton: SequencedButtonEvent | null;
  latestShift: SequencedShiftEvent | null;
  onSaveConfig: (next: AppConfig) => void;
  onSelectProfile: (profileId: string) => void;
  onComplete: () => Promise<void>;
  onSkip: () => Promise<void>;
}

const STEPS = [
  { id: 1, title: "Prepare & Connect Di2" },
  { id: 2, title: "Tap Your Buttons" },
  { id: 3, title: "Test in ROUVY" },
] as const;

export default function OnboardingWizard({
  config,
  bridgeState,
  activeProfile,
  latestButton,
  latestShift,
  onSaveConfig,
  onSelectProfile,
  onComplete,
  onSkip,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<number>(1);
  const [finishing, setFinishing] = useState(false);

  // Step 1 pre-flight state
  const [groupset, setGroupset] = useState<GroupsetId>(
    activeProfile.isIndoorPaddleMode ? "105-di2" : "dura-ace-ultegra"
  );
  const [etubeClosed, setEtubeClosed] = useState(false);
  const [outdoorAck, setOutdoorAck] = useState(false);

  // Step 2 live button capture state
  const [captureStage, setCaptureStage] = useState<CaptureStage>("down");
  const [capturedDownCh, setCapturedDownCh] = useState<number | null>(null);
  const [capturedUpCh, setCapturedUpCh] = useState<number | null>(null);
  const [capturedAuxCh, setCapturedAuxCh] = useState<number[]>([]);
  const baselineBtnSeqRef = useRef<number>(latestButton?.seq ?? 0);

  // Step 3 local echo mode flag
  const [echoActive, setEchoActive] = useState(true);

  // Sync echo-only mode strictly for Step 2 and Step 3 Local Test Pad
  useEffect(() => {
    const shouldEcho = step === 2 || (step === 3 && echoActive);
    void tauri.setEchoOnlyMode(shouldEcho).catch(() => {});
  }, [step, echoActive]);

  // Capture baseline sequence number when entering Step 2 and reset echoActive on Step 3
  useEffect(() => {
    if (step === 2) {
      baselineBtnSeqRef.current = latestButton?.seq ?? 0;
    }
    if (step === 3) {
      setEchoActive(true);
    }
  }, [step]);

  // Always restore echoOnlyMode = false on unmount
  useEffect(() => {
    return () => {
      void tauri.setEchoOnlyMode(false).catch(() => {});
    };
  }, []);

  const applyDetectedChannels = useCallback(
    (downCh: number, upCh: number) => {
      const next = cloneConfig(config);
      const prof = next.profiles.find((p) => p.id === activeProfile.id);
      if (!prof) return;
      prof.swap = false;
      const isIndoor = prof.isIndoorPaddleMode;

      const leftPos = isIndoor ? "leftPaddleX" : "leftHood";
      const rightPos = isIndoor ? "rightPaddleX" : "rightHood";

      // Assign exclusively so duplicate HandlebarPositions can never exist
      assignChannelPositionInProfile(prof, downCh, leftPos, { exclusive: true });
      assignChannelPositionInProfile(prof, upCh, rightPos, { exclusive: true });

      for (const c of prof.channels) {
        if (c.channel === downCh) {
          c.short = { kind: "shiftDown", steps: 1 };
          c.double = { kind: "shiftDown", steps: 2 };
          c.long = { kind: "shiftDown", steps: 3 };
        } else if (c.channel === upCh) {
          c.short = { kind: "shiftUp", steps: 1 };
          c.double = { kind: "shiftUp", steps: 2 };
          c.long = { kind: "shiftUp", steps: 3 };
        }
      }
      onSaveConfig(next);
    },
    [config, activeProfile.id, onSaveConfig]
  );

  // Step 2: Capture live button presses
  useEffect(() => {
    if (step !== 2 || !latestButton) return;
    if (latestButton.seq <= baselineBtnSeqRef.current) return;
    baselineBtnSeqRef.current = latestButton.seq;

    const ch = latestButton.event.channel;
    if (captureStage === "down") {
      setCapturedDownCh(ch);
      setCaptureStage("up");
    } else if (captureStage === "up") {
      if (ch === capturedDownCh) return;
      setCapturedUpCh(ch);
      applyDetectedChannels(capturedDownCh ?? 1, ch);
      setCaptureStage("extra");
    } else {
      if (ch !== capturedDownCh && ch !== capturedUpCh) {
        setCapturedAuxCh((prev) =>
          prev.includes(ch) ? prev : [...prev, ch]
        );
      }
    }
  }, [
    step,
    latestButton,
    captureStage,
    capturedDownCh,
    capturedUpCh,
    applyDetectedChannels,
  ]);

  const handleSelectGroupset = (id: GroupsetId) => {
    setGroupset(id);
    if (id === "105-di2") {
      onSelectProfile("main-paddles-indoor");
    } else {
      onSelectProfile("hood-buttons");
    }
  };

  const handleFinish = async () => {
    setFinishing(true);
    try {
      await tauri.setEchoOnlyMode(false).catch(() => {});
      await onComplete();
    } finally {
      setFinishing(false);
    }
  };

  const handleSkip = async () => {
    setFinishing(true);
    try {
      await tauri.setEchoOnlyMode(false).catch(() => {});
      await onSkip();
    } finally {
      setFinishing(false);
    }
  };

  const needsOutdoorAck =
    groupset === "105-di2" || profileUsesMainPaddles(activeProfile);
  const isConnected = bridgeState.status === "connected";
  const canLeaveStep1 =
    (etubeClosed || isConnected) && (!needsOutdoorAck || outdoorAck);

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-4">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Di2 to ROUVY Setup Guide
          </h1>
          <p className="text-[13px] text-[var(--text-muted)]">
            Step {step} of {STEPS.length} — {STEPS[step - 1].title}
          </p>
        </div>

        {/* Clean 3-step indicator */}
        <nav aria-label="Setup steps" className="flex items-center gap-2">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = s.id < step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id === 1 || canLeaveStep1) setStep(s.id);
                }}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-lg border px-3 text-sm font-medium transition ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                    : done
                      ? "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="tabular-nums">{s.id}.</span>
                <span className="hidden sm:inline">{s.title}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => void handleSkip()}
            disabled={finishing}
            className="ml-2 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-canvas)] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
            {config.onboardingCompleted ? "Exit Setup" : "Skip to App"}
          </button>
        </nav>
      </header>

      {/* Scrollable Body */}
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-2xl space-y-6">
          {step === 1 && (
            <StepConnectDi2
              groupset={groupset}
              activeProfile={activeProfile}
              bridgeState={bridgeState}
              scanTimeoutSecs={config.scanTimeoutSecs}
              etubeClosed={etubeClosed}
              outdoorAck={outdoorAck}
              onSelectGroupset={handleSelectGroupset}
              onChangeEtubeClosed={setEtubeClosed}
              onChangeOutdoorAck={setOutdoorAck}
            />
          )}

          {step === 2 && (
            <StepTapButtons
              captureStage={captureStage}
              capturedDownCh={capturedDownCh}
              capturedUpCh={capturedUpCh}
              capturedAuxCh={capturedAuxCh}
              onStartOver={() => {
                setCaptureStage("down");
                setCapturedDownCh(null);
                setCapturedUpCh(null);
                setCapturedAuxCh([]);
              }}
            />
          )}

          {step === 3 && (
            <StepTestRouvy
              bridgeState={bridgeState}
              latestShift={latestShift}
              echoActive={echoActive}
              onChangeEchoActive={setEchoActive}
            />
          )}
        </div>
      </main>

      {/* Footer Navigation */}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-4">
        {step === 1 ? (
          <button
            type="button"
            onClick={() => void handleSkip()}
            disabled={finishing}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-[var(--border-strong)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
            {config.onboardingCompleted ? "Exit Setup" : "Skip Setup"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-[var(--border-strong)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {step === 1 && !canLeaveStep1 && (
            <span className="text-[13px] text-[var(--text-muted)]">
              {needsOutdoorAck && !outdoorAck
                ? "Confirm the outdoor safety notice above to continue"
                : "Confirm E-Tube is closed above to continue"}
            </span>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(3, s + 1))}
              disabled={step === 1 && !canLeaveStep1}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Continue
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleFinish()}
              disabled={finishing}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[var(--accent)] px-5 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              <Check className="h-4 w-4" />
              {finishing ? "Saving..." : "Finish Setup"}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
