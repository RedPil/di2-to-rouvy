import { rssiToBars } from "../lib/helpers";

interface SignalBarsProps {
  rssi: number | null;
  showDbm?: boolean;
  className?: string;
}

/**
 * Scan-time Bluetooth signal meter.
 * Only rendered in Bluetooth discovery tables and troubleshooting diagnostics
 * (never live connected RSSI on the Ride view).
 */
export default function SignalBars({
  rssi,
  showDbm = true,
  className = "",
}: SignalBarsProps) {
  const bars = rssiToBars(rssi);
  const heights = ["h-1.5", "h-2.5", "h-3.5", "h-4"];

  const activeColor =
    bars >= 3
      ? "bg-[var(--status-connected)]"
      : bars === 2
        ? "bg-[var(--status-warning)]"
        : "bg-[var(--status-error)]";

  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span
        className="inline-flex items-end gap-0.5"
        aria-label={rssi != null ? `Signal ${rssi} dBm` : "Signal unknown"}
      >
        {heights.map((h, i) => (
          <span
            key={h}
            className={`w-1 rounded-xs transition-colors ${h} ${
              i < bars ? activeColor : "bg-[var(--border-strong)]"
            }`}
          />
        ))}
      </span>
      {showDbm && (
        <span className="font-mono text-[13px] tabular-nums text-[var(--text-secondary)]">
          {rssi != null ? `${rssi} dBm` : "--"}
        </span>
      )}
    </span>
  );
}
