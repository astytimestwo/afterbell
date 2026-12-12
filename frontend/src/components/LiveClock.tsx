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

  if (size === "lg") {
    return (
      <div className="tabular font-display leading-none text-navy" role="timer" aria-label={label}>
        {days > 0 && (
          <span className="mr-2 text-2xl font-medium text-navy-500">
            {days}
            <span className="ml-0.5 text-base">d</span>
          </span>
        )}
        <span className="text-[44px] font-semibold tracking-tight sm:text-[52px]">
          {hh}:{mm}
        </span>
        <span className="text-[26px] font-medium text-navy-500 sm:text-[30px]">:{ss}</span>
      </div>
    );
  }
  return (
    <span className="tabular whitespace-nowrap font-display font-semibold text-navy" role="timer" aria-label={label}>
      {days > 0 ? `${days} d ` : ""}
      {hh}:{mm}
      <span className="font-medium text-navy-500">:{ss}</span>
    </span>
  );
}
