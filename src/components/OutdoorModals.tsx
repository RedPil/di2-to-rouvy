import { useEffect } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";

interface OutdoorExitModalProps {
  open: boolean;
  reminderEnabled: boolean;
  showSwitchToHoodButtons?: boolean;
  onToggleReminder: (enabled: boolean) => void;
  onSwitchToHoodButtons: () => void;
  onConfirmQuit: () => void;
  onCancel: () => void;
}

/**
 * Shown on real app exit when Main Paddles Indoor mode or any mapped main
 * paddle was used during the session and the outdoor restore reminder is enabled.
 */
export function OutdoorExitModal({
  open,
  reminderEnabled,
  showSwitchToHoodButtons = true,
  onToggleReminder,
  onSwitchToHoodButtons,
  onConfirmQuit,
  onCancel,
}: OutdoorExitModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="outdoor-exit-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[var(--status-warning)]" />
          <div className="flex-1">
            <h3
              id="outdoor-exit-title"
              className="text-lg font-semibold text-[var(--text-primary)]"
            >
              Outdoor-Ride Safety Check
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
              You used a profile with main shift paddles mapped during this
              session. Before riding outdoors, open the{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                Shimano E-Tube Project
              </strong>{" "}
              app and restore your main shift paddles back to normal derailleur
              shifting.
            </p>
          </div>
        </div>

        <label className="mt-4 flex cursor-pointer items-center gap-2.5 rounded-lg bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={reminderEnabled}
            onChange={(e) => onToggleReminder(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Remind me on exit when main shift paddles are mapped
        </label>

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            Stay Open
          </button>
          {showSwitchToHoodButtons && (
            <button
              type="button"
              onClick={() => {
                onSwitchToHoodButtons();
                onCancel();
              }}
              className="min-h-[40px] rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 text-sm font-medium text-[var(--accent)] hover:opacity-90"
            >
              Switch to Hood Buttons
            </button>
          )}
          <button
            type="button"
            onClick={onConfirmQuit}
            className="min-h-[40px] rounded-lg bg-[var(--status-warning)] px-4 text-sm font-semibold text-white hover:opacity-95"
          >
            Quit App
          </button>
        </div>
      </div>
    </div>
  );
}

interface OutdoorSafetyInfoModalProps {
  open: boolean;
  showSwitchToHoodButtons?: boolean;
  onClose: () => void;
  onSwitchToHoodButtons: () => void;
}

/**
 * Opened when clicking the persistent Indoor Paddles Active safety pill.
 */
export function OutdoorSafetyInfoModal({
  open,
  showSwitchToHoodButtons = true,
  onClose,
  onSwitchToHoodButtons,
}: OutdoorSafetyInfoModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="outdoor-info-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-[var(--status-warning)]" />
            <h3
              id="outdoor-info-title"
              className="text-lg font-semibold text-[var(--text-primary)]"
            >
              Indoor Paddles Safety Checklist
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close safety checklist"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          This indicator stays visible whenever a profile has main shift paddles
          mapped so you remember to restore derailleur shifting before riding
          outdoors.
        </p>

        <ol className="mt-4 space-y-2.5 border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--text-secondary)]">
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <span>
              Close Di2 to ROUVY (or disconnect) so your phone can connect to
              your bike.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <span>
              Open{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                Shimano E-Tube Project
              </strong>{" "}
              and reassign your main paddles back to physical derailleur
              shifting.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warning)]" />
            <span>
              Verify your rear derailleur shifts before taking the bike off the
              trainer.
            </span>
          </li>
        </ol>

        <div className="mt-5 flex justify-end gap-2">
          {showSwitchToHoodButtons && (
            <button
              type="button"
              onClick={() => {
                onSwitchToHoodButtons();
                onClose();
              }}
              className="min-h-[40px] rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 text-sm font-medium text-[var(--accent)] hover:opacity-90"
            >
              Switch to Hood Buttons
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg bg-[var(--bg-elevated)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--border-subtle)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
