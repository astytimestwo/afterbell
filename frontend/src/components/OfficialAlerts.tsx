import { useApi } from "../lib/api";
import { formatIst, formatIstTime } from "../lib/time";
import type { OfficialAlerts as OfficialAlertsData } from "../lib/types";
import { DataBadge, ModeChip, SourceLink } from "./Badges";
import { ReadingGroup } from "./Focus";

/** Today's real alerts from SACHET, the national alert feed, for Odisha. Folded to one line: how many are in force. */
export function OfficialAlertsPanel({ className = "" }: { className?: string }) {
  const { data, error, loading } = useApi<OfficialAlertsData>("/official-alerts", 120000);

  const inForce = data ? data.odisha.filter((a) => a.active).length : 0;
  const stateChip = !data ? null : data.state === "live" ? (
    <ModeChip tone="live">Live {formatIstTime(data.fetched_at)}</ModeChip>
  ) : data.state === "cached" ? (
    <ModeChip tone="warn">{data.label || `Cached at ${formatIst(data.last_ok_at)}`}</ModeChip>
  ) : (
    <ModeChip>Not fetched yet</ModeChip>
  );
  const summary = loading && !data
    ? "Loading the official feed…"
    : !data
      ? "The official alert feed is not available on this server right now."
      : data.odisha.length === 0
        ? "No Odisha alerts are stored yet"
        : inForce === 0
          ? "None in force for Odisha right now"
          : `${inForce} in force for Odisha`;

  return (
    <ReadingGroup
      className={className}
      title="Official alerts"
      summary={summary}
      aside={
        <>
          <DataBadge simulated={false} />
          {stateChip}
        </>
      }
    >
      {error && !data && <p className="text-sm text-muted">The official alert feed is not available on this server right now.</p>}
      {data && (
        <div className="space-y-3">
          {data.odisha.length > 0 && (
            <>
              <p className="text-sm font-semibold text-ink">
                {inForce === 0
                  ? "No official alert is in force for Odisha right now. The most recent ones issued:"
                  : `${inForce} official alert${inForce === 1 ? " is" : "s are"} in force for Odisha.`}
              </p>
              {/* One alert per row, read straight down: the headline, then its event, sender, issue time and status on one line. */}
              <ul className="divide-y divide-line">
                {data.odisha.slice(0, inForce > 0 ? 6 : 3).map((alert) => (
                  <li key={alert.identifier} className="py-3">
                    {!alert.active && <span className="chip mb-1.5 bg-raised text-muted">Expired, issued {formatIst(alert.published_at)}</span>}
                    <p className={`max-w-3xl text-[15px] leading-[22px] ${alert.active ? "text-ink" : "text-muted"}`}>{alert.headline_en || alert.title}</p>
                    <p className="mt-1 text-[13px] text-muted">
                      {[alert.event, alert.severity, alert.sender].filter(Boolean).join(", ")}. Issued {formatIst(alert.published_at)}.{" "}
                      <span className={alert.active ? "font-semibold text-ink" : ""}>{alert.active ? "In force" : "Expired"}</span>.{" "}
                      <span className="whitespace-nowrap">
                        <SourceLink href={alert.link}>CAP file</SourceLink>
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="max-w-[80ch] text-[13px] leading-5 text-muted">
            {data.note} Source: <SourceLink href={data.source.odisha_feed}>{data.source.name}</SourceLink>.
          </p>
        </div>
      )}
    </ReadingGroup>
  );
}
