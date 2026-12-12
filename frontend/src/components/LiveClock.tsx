import { useNow } from "../lib/clock";
import { clockParts } from "../lib/time";

/** The incident clock: time since the first signal. Stops at `until` when the incident is closed. */
export function LiveClock({
  since,
  until,
  size = "sm",
  frozenAtMs,
}: {
  since: string;
  until?: string | null;
  size?: "sm" | "lg";
  /** Replay passes its own clock here, so the display follows the scrubber. */
  frozenAtMs?: number;
}) {
  const live = useNow(1000);
  const end = until ? new Date(until).getTime() : (frozenAtMs ?? live);
  const { days, hh, mm, ss } = clockParts((end - new Date(since).getTime()) / 1000);
  const label = `${days > 0 ? `${days} days ` : ""}${hh} hours ${mm} minutes since the first signal`;

  // At wall size every digit is one height, so the seconds are seen to run; days sit on their own small line.
  if (size === "lg") {
    return (
      <div className="tabular font-display leading-none text-ink" role="timer" aria-label={label}>
        {days > 0 && <p className="mb-1 text-base font-medium leading-5 text-muted">{days} d</p>}
        <p className="text-5xl font-medium tracking-tight lg:text-6xl">
          {hh}:{mm}
          <span className="text-muted">:{ss}</span>
        </p>
      </div>
    );
  }
  return (
    <span className="tabular whitespace-nowrap font-display font-medium text-ink" role="timer" aria-label={label}>
      {days > 0 ? `${days} d ` : ""}
      {hh}:{mm}
      <span className="font-medium text-muted">:{ss}</span>
    </span>
  );
}
