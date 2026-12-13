import { useApi } from "../lib/api";
import { formatIst } from "../lib/time";
import type { OfficialAlerts as OfficialAlertsData } from "../lib/types";
import { DataBadge, ModeChip, SourceLink } from "./Badges";
import { Section } from "./Panel";

/** Today's real alerts from SACHET, the national alert feed, for Odisha. */
export function OfficialAlertsPanel() {
  const { data, error, loading } = useApi<OfficialAlertsData>("/official-alerts", 120000);

  const inForce = data ? data.odisha.filter((a) => a.active).length : 0;
  const stateChip = !data ? null : data.state === "live" ? (
    <ModeChip tone="live">Live, fetched {formatIst(data.fetched_at)}</ModeChip>
  ) : data.state === "cached" ? (
    <ModeChip tone="warn">{data.label || `Cached at ${formatIst(data.last_ok_at)}`}</ModeChip>
  ) : (
    <ModeChip>Not fetched yet</ModeChip>
  );

  return (
    <Section
      title="Official alerts for Odisha"
      aside={
        <>
          <DataBadge simulated={false} />
          {stateChip}
        </>
      }
    >
      {loading && !data && <p className="text-sm text-muted">Loading the official feed…</p>}
      {error && !data && (
        <p className="text-sm text-muted">The official alert feed is not available on this server right now.</p>
      )}
      {data && (
        <div className="space-y-3">
          {data.odisha.length === 0 ? (
            <p className="text-sm text-muted">No Odisha alerts are stored yet</p>
          ) : (
            <>
              <p className="text-sm font-medium text-ink">
                {inForce === 0
                  ? "No official alert is in force for Odisha right now. The most recent ones issued:"
                  : `${inForce} official alert${inForce === 1 ? " is" : "s are"} in force for Odisha.`}
              </p>
              {/* One alert per row, read straight down: the headline, then its event, sender, issue time and status on one line. */}
              <ul className="divide-y divide-line border-t border-line">
                {data.odisha.slice(0, inForce > 0 ? 6 : 3).map((alert) => (
                  <li key={alert.identifier} className="py-3">
                    <p className="max-w-3xl text-sm leading-snug text-ink">{alert.headline_en || alert.title}</p>
                    <p className="mt-1 text-xs text-muted">
                      {[alert.event, alert.severity, alert.sender].filter(Boolean).join(", ")}. Issued {formatIst(alert.published_at)}.{" "}
                      <span className={alert.active ? "font-medium text-ink" : ""}>{alert.active ? "In force" : "Expired"}</span>.{" "}
                      <span className="whitespace-nowrap">
                        <SourceLink href={alert.link}>CAP file</SourceLink>
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="max-w-[90ch] border-t border-line pt-3 text-[13px] leading-5 text-muted">
            {data.note} Source: <SourceLink href={data.source.odisha_feed}>{data.source.name}</SourceLink>.
          </p>
        </div>
      )}
    </Section>
  );
}
