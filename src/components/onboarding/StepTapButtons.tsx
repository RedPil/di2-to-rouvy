import { ArrowDown, ArrowUp, CheckCircle2, RotateCcw } from "lucide-react";

export type CaptureStage = "down" | "up" | "extra";

interface StepTapButtonsProps {
  captureStage: CaptureStage;
  capturedDownCh: number | null;
  capturedUpCh: number | null;
  capturedAuxCh: number[];
  onStartOver: () => void;
}

export default function StepTapButtons({
  captureStage,
  capturedDownCh,
  capturedUpCh,
  capturedAuxCh,
  onStartOver,
}: StepTapButtonsProps) {
  return (
    <>
      <div>
        <h2 className="text-[20px] font-semibold text-[var(--text-primary)]">
          Tap your shift buttons
        </h2>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Press your physical Di2 buttons so we assign Shift Down and Shift Up
          accurately. Keystrokes are paused while you map buttons here.
        </p>
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center">
        {captureStage === "down" && (
          <>
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--shift-down-bg)] text-[var(--shift-down)]">
              <ArrowDown className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
              Press your Shift Down (easier gear) button
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Listening for any Di2 button press on your bike...
            </p>
          </>
        )}

        {captureStage === "up" && (
          <>
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--shift-up-bg)] text-[var(--shift-up)]">
              <ArrowUp className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
              Now press your Shift Up (harder gear) button
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Shift Down saved on Di2 Channel {capturedDownCh}. Press your
              second button now.
            </p>
          </>
        )}

        {captureStage === "extra" && (
          <>
            <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--status-connected-bg)] text-[var(--status-connected)]">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-lg font-semibold text-[var(--text-primary)]">
              Shift buttons mapped
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Shift Down is on Channel {capturedDownCh} and Shift Up is on
              Channel {capturedUpCh}. Press any extra buttons if you have them,
              or continue to Step 3.
            </p>
            {capturedAuxCh.length > 0 && (
              <p className="mt-2 text-[13px] font-medium text-[var(--accent)]">
                Detected extra channels: {capturedAuxCh.join(", ")}
              </p>
            )}
          </>
        )}

        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={onStartOver}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border-strong)] px-4 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-4 w-4" />
            Start Over
          </button>
        </div>
      </div>
    </>
  );
}
