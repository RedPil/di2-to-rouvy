import { useEffect, useState } from "react";
import { Power } from "lucide-react";
import { ModalDialog } from "./ModalDialog";

interface CloseBehaviorModalProps {
  open: boolean;
  canRemember?: boolean;
  onMinimizeToTray: (remember: boolean) => void;
  onQuit: (remember: boolean) => void;
  onCancel: () => void;
}

/**
 * Prompts the user when closing the main window (`×`) if `closeBehavior` is `"ask"`.
 */
export function CloseBehaviorModal({
  open,
  canRemember = true,
  onMinimizeToTray,
  onQuit,
  onCancel,
}: CloseBehaviorModalProps) {
  const [remember, setRemember] = useState(true);

  useEffect(() => {
    if (!open) {
      setRemember(true);
    }
  }, [open]);

  return (
    <ModalDialog
      open={open}
      titleId="close-behavior-title"
      onClose={onCancel}
    >
      <div className="flex items-start gap-3">
        <Power className="mt-0.5 h-6 w-6 shrink-0 text-[var(--accent)]" />
        <div className="flex-1">
          <h3
            id="close-behavior-title"
            className="text-lg font-semibold text-[var(--text-primary)]"
          >
            Close Di2 to ROUVY?
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            Minimizing to the Windows system tray keeps Di2 shifting active in
            the background while ROUVY is open. Quitting disconnects your Di2
            and closes the app completely.
          </p>
        </div>
      </div>

      {canRemember && (
        <label className="mt-4 flex cursor-pointer items-center gap-2.5 rounded-lg bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm text-[var(--text-secondary)]">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Remember my choice (you can change this anytime in Settings)
        </label>
      )}

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[40px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onMinimizeToTray(canRemember && remember)}
          className="min-h-[40px] rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 text-sm font-medium text-[var(--accent)] hover:opacity-90"
        >
          Minimize to Tray
        </button>
        <button
          type="button"
          onClick={() => onQuit(canRemember && remember)}
          className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          Quit App
        </button>
      </div>
    </ModalDialog>
  );
}
