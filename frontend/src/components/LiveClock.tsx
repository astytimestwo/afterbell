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

  // At wall size the clock is the condensed cut, like a departure board. The seconds carry the signal colour while the
  // clock runs, because they are the part seen to move; a stopped clock (closed, or frozen by the replay) has none.
  const running = !until && frozenAtMs === undefined;
  if (size === "lg") {
    return (
      <div className="figure text-ink" role="timer" aria-label={label}>
        {days > 0 && <p className="mb-1 text-lg leading-5 text-muted [font-stretch:87.5%]">{days} d</p>}
        <p className="text-[64px] leading-[0.9] lg:text-[80px]">
          {hh}:{mm}
          <span className={running ? "text-accent" : "text-muted"}>:{ss}</span>
        </p>
      </div>
    );
  }
  return (
    <span className="figure whitespace-nowrap text-[17px] text-ink" role="timer" aria-label={label}>
      {days > 0 ? `${days} d ` : ""}
      {hh}:{mm}
      <span className="text-muted">:{ss}</span>
    </span>
  );
}
