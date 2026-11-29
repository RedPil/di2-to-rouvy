import type {
  ChannelLiveStatus,
  ChannelMapping,
  HandlebarPosition,
  PressType,
  ShiftProfile,
} from "../../types/ipc";
import {
  SHORT_POSITION_LABELS,
  findChannelForPosition,
  formatGestureShortBadge,
  getEffectiveDirection,
} from "../../lib/helpers";

interface HandlebarDiagramProps {
  activeProfile: ShiftProfile;
  channelStatusMap: Map<number, ChannelLiveStatus>;
  selectedPosition: HandlebarPosition;
  activeAnim: {
    channel: number;
    pressType: PressType;
    seq: number;
  } | null;
  showSprintShifters: boolean;
  onSelectPosition: (position: HandlebarPosition) => void;
  onToggleSprintShifters: (enabled: boolean) => void;
}

function getSlotVisualTone(
  mapping: ChannelMapping | undefined,
  swap: boolean,
  isUnmappedHardware: boolean
): "down" | "up" | "key" | "idle" {
  if (!mapping || isUnmappedHardware || mapping.short.kind === "none") {
    return "idle";
  }
  const dir = getEffectiveDirection(mapping.short, swap);
  if (dir === "down") return "down";
  if (dir === "up") return "up";
  return "key";
}

function getToneStroke(tone: "down" | "up" | "key" | "idle"): string {
  switch (tone) {
    case "down":
      return "var(--shift-down)";
    case "up":
      return "var(--shift-up)";
    case "key":
      return "var(--accent)";
    default:
      return "var(--svg-paddle-stroke)";
  }
}

export default function HandlebarDiagram({
  activeProfile,
  channelStatusMap,
  selectedPosition,
  activeAnim,
  showSprintShifters,
  onSelectPosition,
  onToggleSprintShifters,
}: HandlebarDiagramProps) {
  const getSlotState = (pos: HandlebarPosition) => {
    const mapping = findChannelForPosition(activeProfile, pos);
    const hwStatus = mapping ? channelStatusMap.get(mapping.channel) : undefined;
    const isUnmappedHw = hwStatus === "unmapped";
    const tone = getSlotVisualTone(mapping, activeProfile.swap, isUnmappedHw);
    const isSelected = selectedPosition === pos;
    const isAnimating =
      activeAnim !== null && mapping?.channel === activeAnim.channel;
    return {
      mapping,
      hwStatus,
      isUnmappedHw,
      tone,
      stroke: getToneStroke(tone),
      isSelected,
      isAnimating,
    };
  };

  const leftHood = getSlotState("leftHood");
  const rightHood = getSlotState("rightHood");
  const leftPaddleY = getSlotState("leftPaddleY");
  const rightPaddleY = getSlotState("rightPaddleY");
  const leftPaddleX = getSlotState("leftPaddleX");
  const rightPaddleX = getSlotState("rightPaddleX");
  const leftSprint = getSlotState("leftSprint");
  const rightSprint = getSlotState("rightSprint");

  const leftPositions: HandlebarPosition[] = showSprintShifters
    ? ["leftHood", "leftPaddleY", "leftPaddleX", "leftSprint"]
    : ["leftHood", "leftPaddleY", "leftPaddleX"];

  const rightPositions: HandlebarPosition[] = showSprintShifters
    ? ["rightHood", "rightPaddleY", "rightPaddleX", "rightSprint"]
    : ["rightHood", "rightPaddleY", "rightPaddleX"];

  const renderCalloutPill = (pos: HandlebarPosition) => {
    const state = getSlotState(pos);
    const badgeText = state.mapping
      ? state.isUnmappedHw
        ? "Not set in E-Tube"
        : formatGestureShortBadge(state.mapping.short, activeProfile.swap)
      : "Unassigned";

    const badgeClasses =
      state.tone === "down"
        ? "bg-[var(--shift-down-bg)] text-[var(--shift-down)] border-[var(--shift-down-border)]"
        : state.tone === "up"
          ? "bg-[var(--shift-up-bg)] text-[var(--shift-up)] border-[var(--shift-up-border)]"
          : state.tone === "key"
            ? "bg-[var(--shortcut-bg)] text-[var(--shortcut)] border-[var(--shortcut-border)]"
            : "bg-[var(--bg-elevated)] text-[var(--text-muted)] border-transparent";

    const pressClasses =
      state.tone === "down"
        ? "border-[var(--shift-down)] bg-[var(--shift-down-bg)] ring-2 ring-[var(--shift-down)]"
        : state.tone === "up"
          ? "border-[var(--shift-up)] bg-[var(--shift-up-bg)] ring-2 ring-[var(--shift-up)]"
          : state.tone === "key"
            ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]"
            : "border-[var(--text-primary)] bg-[var(--bg-elevated)] ring-2 ring-[var(--text-primary)]";

    return (
      <button
        key={pos}
        type="button"
        onClick={() => onSelectPosition(pos)}
        aria-pressed={state.isSelected}
        className={`flex min-h-[56px] w-full flex-col items-start justify-center gap-1 rounded-lg border px-3 py-2 text-left transition ${
          state.isAnimating
            ? pressClasses
            : state.isSelected
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-card)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]"
        }`}
      >
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
            {SHORT_POSITION_LABELS[pos]}
          </span>
          {state.mapping && (
            <span className="font-mono text-[13px] font-medium text-[var(--text-muted)]">
              Ch {state.mapping.channel}
            </span>
          )}
        </div>
        <span
          className={`inline-flex rounded-md border px-2 py-0.5 text-[13px] font-semibold leading-tight ${badgeClasses}`}
        >
          {badgeText}
        </span>
      </button>
    );
  };

  return (
    <section className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 min-[820px]:col-span-7">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Handlebar Buttons
          </h2>
          <div className="flex items-center gap-4 text-[13px] font-medium">
            <span className="inline-flex items-center gap-1.5 text-[var(--shift-down)]">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--shift-down)]" />
              Shift Down
            </span>
            <span className="inline-flex items-center gap-1.5 text-[var(--shift-up)]">
              <span className="h-2.5 w-2.5 rounded-full bg-[var(--shift-up)]" />
              Shift Up
            </span>
          </div>
        </div>

        {/* Approved Front-View 2-Paddle Dura-Ace STI SVG (adaptive light/dark hardware colors, zero microscopic SVG callout text) */}
        <div className="rounded-lg bg-[var(--svg-backdrop)] px-2 py-1">
          <svg
            viewBox="130 44 340 222"
            className="mx-auto h-auto max-h-[200px] w-full max-w-[360px] select-none"
            role="img"
            aria-label="Road bike Shimano Di2 STI handlebar front view with top hoods and outer and inner shift paddles"
          >
            <defs>
              <linearGradient id="aeroWingGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--svg-bar-top)" />
                <stop offset="50%" stopColor="var(--svg-bar-mid)" />
                <stop offset="100%" stopColor="var(--svg-bar-bot)" />
              </linearGradient>
              <linearGradient id="frameFade" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--svg-frame-top)" />
                <stop offset="65%" stopColor="var(--svg-frame-mid)" stopOpacity="0.8" />
                <stop offset="100%" stopColor="var(--svg-backdrop)" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="barTapeGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="var(--svg-tape-a)" />
                <stop offset="45%" stopColor="var(--svg-tape-b)" />
                <stop offset="100%" stopColor="var(--svg-tape-c)" />
              </linearGradient>
              <linearGradient id="rubberHoodGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="var(--svg-hood-a)" />
                <stop offset="55%" stopColor="var(--svg-hood-b)" />
                <stop offset="100%" stopColor="var(--svg-hood-c)" />
              </linearGradient>
              <linearGradient id="brakeBladeGrad" x1="0" y1="0" x2="1" y2="0.5">
                <stop offset="0%" stopColor="var(--svg-blade-a)" />
                <stop offset="45%" stopColor="var(--svg-blade-b)" />
                <stop offset="100%" stopColor="var(--svg-blade-c)" />
              </linearGradient>
              <linearGradient id="bladeChromeGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--svg-chrome-a)" stopOpacity="0.85" />
                <stop offset="50%" stopColor="var(--svg-chrome-b)" stopOpacity="0.6" />
                <stop offset="100%" stopColor="var(--svg-chrome-a)" stopOpacity="0.78" />
              </linearGradient>
              <linearGradient id="outerPaddleGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--svg-outer-a)" />
                <stop offset="55%" stopColor="var(--svg-outer-b)" />
                <stop offset="100%" stopColor="var(--svg-outer-c)" />
              </linearGradient>
              <linearGradient id="innerPaddleGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--svg-inner-a)" />
                <stop offset="55%" stopColor="var(--svg-inner-b)" />
                <stop offset="100%" stopColor="var(--svg-inner-c)" />
              </linearGradient>
            </defs>

            {/* Headtube & Aero Top Bar */}
            <path
              d="M 280 132 L 320 132 L 323 262 L 277 262 Z"
              fill="url(#frameFade)"
            />
            <path
              d="M 192 110 L 408 110 C 414 110, 416 121, 408 122 L 348 122 C 330 123, 321 128, 320 142 L 280 142 C 279 128, 270 123, 252 122 L 192 122 C 184 121, 186 110, 192 110 Z"
              fill="url(#aeroWingGrad)"
              stroke="var(--svg-bar-stroke)"
              strokeWidth="1.2"
            />
            <line
              x1="208"
              y1="113"
              x2="392"
              y2="113"
              stroke="var(--svg-bar-highlight)"
              strokeWidth="1.2"
              strokeLinecap="round"
              opacity="0.35"
            />
            <rect
              x="282"
              y="108"
              width="36"
              height="10.5"
              rx="4.5"
              fill="var(--svg-stem-fill)"
              stroke="var(--svg-stem-stroke)"
              strokeWidth="1"
            />

            {/* Vertical Wrapped Drops */}
            <path
              d="M 194 116 C 180 120, 175 138, 175 168 L 176 226 C 176 242, 181 250, 187 250"
              fill="none"
              stroke="var(--svg-tape-shadow)"
              strokeWidth="24"
              strokeLinecap="round"
            />
            <path
              d="M 194 116 C 180 120, 175 138, 175 168 L 176 226 C 176 242, 181 250, 187 250"
              fill="none"
              stroke="url(#barTapeGrad)"
              strokeWidth="20"
              strokeLinecap="round"
            />
            <path
              d="M 176 144 L 176 226 C 176 240, 180 247, 185 249"
              fill="none"
              stroke="var(--svg-tape-rib)"
              strokeWidth="16"
              strokeDasharray="2.5 5.5"
              opacity="0.3"
            />

            <path
              d="M 406 116 C 420 120, 425 138, 425 168 L 424 226 C 424 242, 419 250, 413 250"
              fill="none"
              stroke="var(--svg-tape-shadow)"
              strokeWidth="24"
              strokeLinecap="round"
            />
            <path
              d="M 406 116 C 420 120, 425 138, 425 168 L 424 226 C 424 242, 419 250, 413 250"
              fill="none"
              stroke="url(#barTapeGrad)"
              strokeWidth="20"
              strokeLinecap="round"
            />
            <path
              d="M 424 144 L 424 226 C 424 240, 420 247, 415 249"
              fill="none"
              stroke="var(--svg-tape-rib)"
              strokeWidth="16"
              strokeDasharray="2.5 5.5"
              opacity="0.3"
            />

            {/* LEFT SHIMANO DURA-ACE R9270 STI LEVER */}
            <g>
              <path
                d="M 172 132 C 172 110, 178 84, 186 68 C 191 58, 204 59, 207 70 C 210 83, 207 108, 204 130 C 202 139, 194 142, 182 140 C 175 139, 172 136, 172 132 Z"
                fill="url(#rubberHoodGrad)"
                stroke="var(--svg-hood-stroke)"
                strokeWidth="1.5"
              />
              <path
                d="M 177 104 Q 186 105 190 97 Q 194 108 193 125"
                fill="none"
                stroke="var(--svg-hood-trim)"
                strokeWidth="1.15"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.35"
              />

              {/* Left Inner Stepped Di2 Paddle (Y) */}
              <path
                d="M 199 135 L 211 138 C 213 155, 210 172, 204 185 C 201 190, 194 188, 195 181 C 199 168, 200 152, 198 137 Z"
                fill={
                  leftPaddleY.isAnimating
                    ? leftPaddleY.stroke
                    : "url(#innerPaddleGrad)"
                }
                stroke={
                  leftPaddleY.isAnimating
                    ? "var(--text-primary)"
                    : leftPaddleY.isSelected
                      ? "var(--accent)"
                      : leftPaddleY.stroke
                }
                strokeWidth={
                  leftPaddleY.isAnimating
                    ? 3
                    : leftPaddleY.isSelected || leftPaddleY.tone !== "idle"
                      ? 2.2
                      : 1.25
                }
                onClick={() => onSelectPosition("leftPaddleY")}
                className="cursor-pointer"
              />
              <line x1="198" y1="166" x2="207" y2="168" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />
              <line x1="197" y1="171" x2="206" y2="173" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />
              <line x1="196" y1="176" x2="204" y2="178" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />

              {/* Left Outer Di2 Paddle (X) */}
              <path
                d="M 188 138 L 200 141 C 198 172, 192 200, 183 224 C 180 229, 173 227, 174 220 C 181 196, 186 168, 187 140 Z"
                fill={
                  leftPaddleX.isAnimating
                    ? leftPaddleX.stroke
                    : "url(#outerPaddleGrad)"
                }
                stroke={
                  leftPaddleX.isAnimating
                    ? "var(--text-primary)"
                    : leftPaddleX.isSelected
                      ? "var(--accent)"
                      : leftPaddleX.stroke
                }
                strokeWidth={
                  leftPaddleX.isAnimating
                    ? 3
                    : leftPaddleX.isSelected || leftPaddleX.tone !== "idle"
                      ? 2.2
                      : 1.25
                }
                onClick={() => onSelectPosition("leftPaddleX")}
                className="cursor-pointer"
              />
              <line x1="178" y1="212" x2="185" y2="214" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.5" pointerEvents="none" />

              {/* Left Carbon Brake Blade */}
              <path
                d="M 181 128 L 195 132 C 191 164, 181 202, 166 240 C 163 247, 153 244, 155 236 C 167 198, 176 162, 181 128 Z"
                fill="url(#brakeBladeGrad)"
                stroke="var(--svg-blade-stroke)"
                strokeWidth="1.25"
                pointerEvents="none"
              />
              <path
                d="M 186 138 C 180 172, 171 206, 161 238"
                fill="none"
                stroke="url(#bladeChromeGrad)"
                strokeWidth="2"
                strokeLinecap="round"
                pointerEvents="none"
              />

              {/* Left Top Hood Button Cap (A) */}
              <rect
                x="190"
                y="65"
                width="13"
                height="18"
                rx="5.5"
                transform="rotate(10 196 74)"
                fill={
                  leftHood.isAnimating || leftHood.tone !== "idle"
                    ? leftHood.stroke
                    : "var(--svg-cap-fill)"
                }
                stroke={
                  leftHood.isAnimating
                    ? "var(--text-primary)"
                    : leftHood.isSelected
                      ? "var(--accent)"
                      : leftHood.stroke
                }
                strokeWidth={
                  leftHood.isAnimating ? 3 : leftHood.isSelected ? 2.4 : 1.5
                }
                onClick={() => onSelectPosition("leftHood")}
                className="cursor-pointer"
              />
            </g>

            {/* RIGHT SHIMANO DURA-ACE R9270 STI LEVER (Mirrored x=300) */}
            <g>
              <path
                d="M 428 132 C 428 110, 422 84, 414 68 C 409 58, 396 59, 393 70 C 390 83, 393 108, 396 130 C 398 139, 406 142, 418 140 C 425 139, 428 136, 428 132 Z"
                fill="url(#rubberHoodGrad)"
                stroke="var(--svg-hood-stroke)"
                strokeWidth="1.5"
              />
              <path
                d="M 423 104 Q 414 105 410 97 Q 406 108 407 125"
                fill="none"
                stroke="var(--svg-hood-trim)"
                strokeWidth="1.15"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.35"
              />

              {/* Right Inner Stepped Di2 Paddle (Y) */}
              <path
                d="M 401 135 L 389 138 C 387 155, 390 172, 396 185 C 399 190, 406 188, 405 181 C 401 168, 400 152, 402 137 Z"
                fill={
                  rightPaddleY.isAnimating
                    ? rightPaddleY.stroke
                    : "url(#innerPaddleGrad)"
                }
                stroke={
                  rightPaddleY.isAnimating
                    ? "var(--text-primary)"
                    : rightPaddleY.isSelected
                      ? "var(--accent)"
                      : rightPaddleY.stroke
                }
                strokeWidth={
                  rightPaddleY.isAnimating
                    ? 3
                    : rightPaddleY.isSelected || rightPaddleY.tone !== "idle"
                      ? 2.2
                      : 1.25
                }
                onClick={() => onSelectPosition("rightPaddleY")}
                className="cursor-pointer"
              />
              <line x1="402" y1="166" x2="393" y2="168" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />
              <line x1="403" y1="171" x2="394" y2="173" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />
              <line x1="404" y1="176" x2="396" y2="178" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.65" pointerEvents="none" />

              {/* Right Outer Di2 Paddle (X) */}
              <path
                d="M 412 138 L 400 141 C 402 172, 408 200, 417 224 C 420 229, 427 227, 426 220 C 419 196, 414 168, 413 140 Z"
                fill={
                  rightPaddleX.isAnimating
                    ? rightPaddleX.stroke
                    : "url(#outerPaddleGrad)"
                }
                stroke={
                  rightPaddleX.isAnimating
                    ? "var(--text-primary)"
                    : rightPaddleX.isSelected
                      ? "var(--accent)"
                      : rightPaddleX.stroke
                }
                strokeWidth={
                  rightPaddleX.isAnimating
                    ? 3
                    : rightPaddleX.isSelected || rightPaddleX.tone !== "idle"
                      ? 2.2
                      : 1.25
                }
                onClick={() => onSelectPosition("rightPaddleX")}
                className="cursor-pointer"
              />
              <line x1="422" y1="212" x2="415" y2="214" stroke="var(--svg-ridge)" strokeWidth="1.1" strokeLinecap="round" opacity="0.5" pointerEvents="none" />

              {/* Right Carbon Brake Blade */}
              <path
                d="M 419 128 L 405 132 C 409 164, 419 202, 434 240 C 437 247, 447 244, 445 236 C 433 198, 424 162, 419 128 Z"
                fill="url(#brakeBladeGrad)"
                stroke="var(--svg-blade-stroke)"
                strokeWidth="1.25"
                pointerEvents="none"
              />
              <path
                d="M 414 138 C 420 172, 429 206, 439 238"
                fill="none"
                stroke="url(#bladeChromeGrad)"
                strokeWidth="2"
                strokeLinecap="round"
                pointerEvents="none"
              />

              {/* Right Top Hood Button Cap (A) */}
              <rect
                x="397"
                y="65"
                width="13"
                height="18"
                rx="5.5"
                transform="rotate(-10 404 74)"
                fill={
                  rightHood.isAnimating || rightHood.tone !== "idle"
                    ? rightHood.stroke
                    : "var(--svg-cap-fill)"
                }
                stroke={
                  rightHood.isAnimating
                    ? "var(--text-primary)"
                    : rightHood.isSelected
                      ? "var(--accent)"
                      : rightHood.stroke
                }
                strokeWidth={
                  rightHood.isAnimating ? 3 : rightHood.isSelected ? 2.4 : 1.5
                }
                onClick={() => onSelectPosition("rightHood")}
                className="cursor-pointer"
              />
            </g>

            {/* Optional Sprint / Satellite Shifter Pods */}
            {showSprintShifters && (
              <g>
                <rect
                  x="176"
                  y="236"
                  width="14"
                  height="12"
                  rx="4.5"
                  fill={
                    leftSprint.isAnimating || leftSprint.tone !== "idle"
                      ? leftSprint.stroke
                      : "var(--svg-cap-fill)"
                  }
                  stroke={
                    leftSprint.isAnimating
                      ? "var(--text-primary)"
                      : leftSprint.isSelected
                        ? "var(--accent)"
                        : leftSprint.stroke
                  }
                  strokeWidth={
                    leftSprint.isAnimating ? 3 : leftSprint.isSelected ? 2.2 : 1.4
                  }
                  onClick={() => onSelectPosition("leftSprint")}
                  className="cursor-pointer"
                />
                <rect
                  x="410"
                  y="236"
                  width="14"
                  height="12"
                  rx="4.5"
                  fill={
                    rightSprint.isAnimating || rightSprint.tone !== "idle"
                      ? rightSprint.stroke
                      : "var(--svg-cap-fill)"
                  }
                  stroke={
                    rightSprint.isAnimating
                      ? "var(--text-primary)"
                      : rightSprint.isSelected
                        ? "var(--accent)"
                        : rightSprint.stroke
                  }
                  strokeWidth={
                    rightSprint.isAnimating ? 3 : rightSprint.isSelected ? 2.2 : 1.4
                  }
                  onClick={() => onSelectPosition("rightSprint")}
                  className="cursor-pointer"
                />
              </g>
            )}
          </svg>
        </div>

        {/* Crisp Real HTML Callout Pills (13px-14px, zero microscopic SVG text!) */}
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-[var(--text-muted)]">
              Left Lever
            </p>
            {leftPositions.map(renderCalloutPill)}
          </div>
          <div className="space-y-2">
            <p className="text-[13px] font-semibold text-[var(--text-muted)]">
              Right Lever
            </p>
            {rightPositions.map(renderCalloutPill)}
          </div>
        </div>
      </div>

      <label className="mt-4 flex cursor-pointer items-center gap-2.5 border-t border-[var(--border-subtle)] pt-3 text-sm text-[var(--text-secondary)]">
        <input
          type="checkbox"
          checked={showSprintShifters}
          onChange={(e) => onToggleSprintShifters(e.target.checked)}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        Show sprint / satellite buttons
      </label>
    </section>
  );
}
