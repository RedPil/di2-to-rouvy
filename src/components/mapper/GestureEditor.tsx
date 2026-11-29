import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Ear } from "lucide-react";
import type {
  ChannelLiveStatus,
  ChannelMapping,
  GestureAction,
  HandlebarPosition,
  PressType,
  ShiftProfile,
} from "../../types/ipc";
import {
  FALLBACK_SUPPORTED_KEYS,
  POSITION_LABELS,
  ROUVY_SHORTCUTS,
  channelStatusLabel,
  formatGestureLabel,
  formatKeycap,
  getChannelPositions,
  resolveGestureKey,
} from "../../lib/helpers";

type ActionKindUi = "shiftDown" | "shiftUp" | "shortcut" | "customKey" | "none";

function classifyAction(action: GestureAction): ActionKindUi {
  if (action.kind === "none") return "none";
  if (action.kind === "shiftDown") return "shiftDown";
  if (action.kind === "shiftUp") return "shiftUp";
  const isRouvyShortcut = ROUVY_SHORTCUTS.some(
    (s) => s.key.toLowerCase() === action.key.toLowerCase()
  );
  return isRouvyShortcut ? "shortcut" : "customKey";
}

interface GestureRowProps {
  title: string;
  hint: string;
  action: GestureAction;
  profile: ShiftProfile;
  supportedKeys: string[];
  collapsible?: boolean;
  defaultOpen?: boolean;
  resetKey: string;
  onChange: (next: GestureAction) => void;
}

function GestureRow({
  title,
  hint,
  action,
  profile,
  supportedKeys,
  collapsible = false,
  defaultOpen = true,
  resetKey,
  onChange,
}: GestureRowProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [explicitCustomMode, setExplicitCustomMode] = useState(false);

  // Reset local UI mode when switching slots/channels
  useEffect(() => {
    setExplicitCustomMode(false);
    setOpen(defaultOpen);
  }, [resetKey, defaultOpen]);

  const classified = classifyAction(action);
  const mode: ActionKindUi =
    explicitCustomMode && action.kind === "key" ? "customKey" : classified;

  const keyOptions =
    supportedKeys.length > 0 ? supportedKeys : FALLBACK_SUPPORTED_KEYS;

  const handleModeChange = (nextMode: ActionKindUi) => {
    if (nextMode === "customKey") {
      setExplicitCustomMode(true);
      const isCurrentlyNonShortcutKey =
        action.kind === "key" &&
        !ROUVY_SHORTCUTS.some(
          (s) => s.key.toLowerCase() === action.key.toLowerCase()
        );
      onChange({
        kind: "key",
        key: isCurrentlyNonShortcutKey ? action.key : "f1",
        count: 1,
      });
      return;
    }

    setExplicitCustomMode(false);
    switch (nextMode) {
      case "none":
        onChange({ kind: "none" });
        break;
      case "shiftDown":
        onChange({
          kind: "shiftDown",
          steps:
            action.kind === "shiftDown" || action.kind === "shiftUp"
              ? action.steps
              : title === "Double Press"
                ? 2
                : title === "Long Press"
                  ? 3
                  : 1,
        });
        break;
      case "shiftUp":
        onChange({
          kind: "shiftUp",
          steps:
            action.kind === "shiftDown" || action.kind === "shiftUp"
              ? action.steps
              : title === "Double Press"
                ? 2
                : title === "Long Press"
                  ? 3
                  : 1,
        });
        break;
      case "shortcut":
        onChange({ kind: "key", key: "space", count: 1 });
        break;
    }
  };

  const resolvedKey = resolveGestureKey(action, profile);
  const summary = formatGestureLabel(action, profile.swap);

  const controls = (
    <div className="mt-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={mode}
          onChange={(e) => handleModeChange(e.target.value as ActionKindUi)}
          aria-label={`${title} action`}
          className="min-h-[40px] min-w-[160px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)]"
        >
          <option value="shiftDown">
            {profile.swap
              ? "Shift Up (Swapped Down)"
              : "Shift Down (Easier Gear)"}
          </option>
          <option value="shiftUp">
            {profile.swap
              ? "Shift Down (Swapped Up)"
              : "Shift Up (Harder Gear)"}
          </option>
          <option value="shortcut">ROUVY Shortcut</option>
          <option value="customKey">Custom Key</option>
          <option value="none">Disabled</option>
        </select>

        {(action.kind === "shiftDown" || action.kind === "shiftUp") && (
          <div className="inline-flex min-h-[40px] items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)]">
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...action,
                  steps: Math.max(1, action.steps - 1),
                })
              }
              className="px-3 py-1.5 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              aria-label="Decrease shift steps"
            >
              -
            </button>
            <span className="min-w-[38px] text-center font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">
              {action.steps}x
            </span>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...action,
                  steps: Math.min(5, action.steps + 1),
                })
              }
              className="px-3 py-1.5 text-sm font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              aria-label="Increase shift steps"
            >
              +
            </button>
          </div>
        )}
      </div>

      {mode === "shortcut" && action.kind === "key" && (
        <select
          value={action.key.toLowerCase()}
          onChange={(e) =>
            onChange({ kind: "key", key: e.target.value, count: 1 })
          }
          aria-label={`${title} ROUVY shortcut`}
          className="min-h-[40px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)]"
        >
          {ROUVY_SHORTCUTS.map((sc) => (
            <option key={sc.key} value={sc.key}>
              {sc.label} ({formatKeycap(sc.key)})
            </option>
          ))}
        </select>
      )}

      {mode === "customKey" && action.kind === "key" && (
        <select
          value={action.key.toLowerCase()}
          onChange={(e) =>
            onChange({ kind: "key", key: e.target.value, count: 1 })
          }
          aria-label={`${title} custom key`}
          className="min-h-[40px] w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 font-mono text-sm font-medium text-[var(--text-primary)]"
        >
          {keyOptions.map((k) => (
            <option key={k} value={k}>
              {formatKeycap(k)}
            </option>
          ))}
        </select>
      )}
    </div>
  );

  if (!collapsible) {
    return (
      <div className="py-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {title}
            </p>
            <p className="text-[13px] text-[var(--text-muted)]">{hint}</p>
          </div>
          {resolvedKey && (
            <span className="keycap">{formatKeycap(resolvedKey)}</span>
          )}
        </div>
        {controls}
      </div>
    );
  }

  return (
    <div className="py-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg px-1 text-left hover:bg-[var(--bg-elevated)]"
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" />
          )}
          <span className="text-sm font-semibold text-[var(--text-primary)]">
            {title}
          </span>
        </div>
        <span className="text-[13px] font-medium text-[var(--text-secondary)]">
          {summary}
        </span>
      </button>
      {open && <div className="pl-1 pt-1">{controls}</div>}
    </div>
  );
}

interface GestureEditorProps {
  activeProfile: ShiftProfile;
  selectedPosition: HandlebarPosition;
  selectedMapping: ChannelMapping | undefined;
  channelStatusMap: Map<number, ChannelLiveStatus>;
  supportedKeys: string[];
  listeningBind: boolean;
  onToggleListenAndBind: () => void;
  onAssignChannel: (channel: number, position: HandlebarPosition) => void;
  onUnassignPosition: (position: HandlebarPosition) => void;
  onUpdateGesture: (
    channel: number,
    pressType: PressType,
    action: GestureAction
  ) => void;
}

export default function GestureEditor({
  activeProfile,
  selectedPosition,
  selectedMapping,
  channelStatusMap,
  supportedKeys,
  listeningBind,
  onToggleListenAndBind,
  onAssignChannel,
  onUnassignPosition,
  onUpdateGesture,
}: GestureEditorProps) {
  const sharedPositions = selectedMapping
    ? getChannelPositions(selectedMapping).filter((p) => p !== selectedPosition)
    : [];

  return (
    <section className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 min-[820px]:col-span-5">
      <div className="border-b border-[var(--border-subtle)] pb-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              {POSITION_LABELS[selectedPosition]}
            </h2>
            <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
              {selectedMapping
                ? `Di2 Channel ${selectedMapping.channel} · ${channelStatusLabel(
                    channelStatusMap.get(selectedMapping.channel) ?? "unknown"
                  )}`
                : "Not linked to a Di2 button channel"}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            value={selectedMapping ? String(selectedMapping.channel) : "none"}
            onChange={(e) => {
              const val = e.target.value;
              if (val === "none") {
                onUnassignPosition(selectedPosition);
              } else {
                onAssignChannel(Number(val), selectedPosition);
              }
            }}
            aria-label="Assigned Di2 channel"
            className="min-h-[40px] min-w-[125px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium text-[var(--text-primary)]"
          >
            <option value="none">Unassigned</option>
            {[1, 2, 3, 4].map((ch) => (
              <option key={ch} value={String(ch)}>
                Di2 Channel {ch}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleListenAndBind}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 text-sm font-semibold transition ${
              listeningBind
                ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                : "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--border-subtle)]"
            }`}
          >
            <Ear className="h-4 w-4" />
            {listeningBind ? "Listening..." : "Listen & Bind"}
          </button>
        </div>

        {listeningBind && (
          <p className="mt-2.5 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-[13px] font-medium text-[var(--accent)]">
            Press the button on your bike to assign it here (press Esc to
            cancel).
          </p>
        )}

        {selectedMapping && sharedPositions.length > 0 && (
          <p className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[13px] text-[var(--text-secondary)]">
            Also linked to{" "}
            <strong className="font-semibold text-[var(--text-primary)]">
              {sharedPositions.map((p) => POSITION_LABELS[p]).join(", ")}
            </strong>
            . Gesture settings apply to all buttons on Di2 Channel{" "}
            {selectedMapping.channel}.
          </p>
        )}
      </div>

      {selectedMapping ? (
        <div className="divide-y divide-[var(--border-subtle)]">
          <GestureRow
            title="Short Press"
            hint="Single click on the lever"
            action={selectedMapping.short}
            profile={activeProfile}
            supportedKeys={supportedKeys}
            collapsible={false}
            defaultOpen={true}
            resetKey={`${activeProfile.id}-${selectedPosition}-${selectedMapping.channel}-short`}
            onChange={(a) =>
              onUpdateGesture(selectedMapping.channel, "short", a)
            }
          />

          <GestureRow
            title="Double Press"
            hint="Two quick clicks"
            action={selectedMapping.double}
            profile={activeProfile}
            supportedKeys={supportedKeys}
            collapsible={true}
            defaultOpen={false}
            resetKey={`${activeProfile.id}-${selectedPosition}-${selectedMapping.channel}-double`}
            onChange={(a) =>
              onUpdateGesture(selectedMapping.channel, "double", a)
            }
          />

          <GestureRow
            title="Long Press"
            hint="Press and hold"
            action={selectedMapping.long}
            profile={activeProfile}
            supportedKeys={supportedKeys}
            collapsible={true}
            defaultOpen={false}
            resetKey={`${activeProfile.id}-${selectedPosition}-${selectedMapping.channel}-long`}
            onChange={(a) =>
              onUpdateGesture(selectedMapping.channel, "long", a)
            }
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            This button is currently unassigned
          </p>
          <p className="mt-1 max-w-[26ch] text-sm text-[var(--text-muted)]">
            Choose a Di2 channel above or click Listen &amp; Bind and press
            the button on your bike.
          </p>
        </div>
      )}
    </section>
  );
}
