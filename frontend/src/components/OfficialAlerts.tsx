import { useApi } from "../lib/api";
import { formatIst, formatIstDate } from "../lib/time";
import type { OfficialAlerts as OfficialAlertsData } from "../lib/types";
import { DataBadge, ModeChip, SourceLink } from "./Badges";
import { Panel } from "./Panel";

/** Today's real alerts from SACHET, the national alert feed, for Odisha. */
export function OfficialAlertsPanel() {
  const { data, error, loading } = useApi<OfficialAlertsData>("/official-alerts", 120000);

  const stateChip = !data ? null : data.state === "live" ? (
    <ModeChip tone="live">Live, fetched {formatIst(data.fetched_at)}</ModeChip>
  ) : data.state === "cached" ? (
    <ModeChip tone="warn">Feed unreachable. Cached at {formatIst(data.last_ok_at)}</ModeChip>
  ) : (
    <ModeChip>Not fetched yet</ModeChip>
  );

  return (
    <Panel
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
            <p className="text-sm text-muted">No Odisha alerts are stored yet.</p>
          ) : (
            <ul className="grid gap-x-6 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
              {data.odisha.slice(0, 6).map((alert) => (
                <li key={alert.identifier} className="border-l-2 border-navy-200 pl-3">
                  <p className="text-sm font-medium leading-snug text-ink">{alert.headline_en || alert.title}</p>
                  <p className="mt-1 text-xs text-muted">
                    {[alert.event, alert.severity, alert.sender].filter(Boolean).join(", ")}
                  </p>
                  <p className="text-xs text-muted">
                    {formatIst(alert.published_at)}, {alert.active ? "in force" : "expired"}.{" "}
                    <SourceLink href={alert.link}>CAP file</SourceLink>
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line pt-2.5 text-xs text-muted">
            {data.note} The national feed holds {data.all_india.items} alerts, {data.all_india.published_today_ist} published today.
            {data.newest_odisha_at ? ` Newest Odisha item: ${formatIstDate(data.newest_odisha_at)}.` : ""} Source:{" "}
            <SourceLink href={data.source.odisha_feed}>{data.source.name}</SourceLink>.
          </p>
        </div>
      )}
    </Panel>
  );
}
