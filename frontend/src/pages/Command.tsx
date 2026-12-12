import { PlayCircle } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { BandTag, DataBadge, SeverityTag } from "../components/Badges";
import { BriefingPanel } from "../components/Briefing";
import { DistrictMap, type MapMode } from "../components/DistrictMap";
import { LiveClock } from "../components/LiveClock";
import { OfficialAlertsPanel } from "../components/OfficialAlerts";
import { LoadState, PageHeader, Panel } from "../components/Panel";
import { useApi } from "../lib/api";
import { syncServerTime } from "../lib/clock";
import type { DistrictSummary, IncidentSummary } from "../lib/types";

type Summary = { districts: DistrictSummary[]; hazards: { key: string; label: string }[] };
type IncidentList = { incidents: IncidentSummary[]; now: string };

// The three readiness layers sit under one "Readiness" label, so the five switches fit on one row.
const MODES: { key: MapMode; label: string; short: string; readiness: boolean }[] = [
  { key: "incidents", label: "Open incidents", short: "Open incidents", readiness: false },
  { key: "history", label: "Outbreak history", short: "Outbreak history", readiness: false },
  { key: "methanol", label: "Methanol readiness", short: "Methanol", readiness: true },
  { key: "snakebite", label: "Snakebite readiness", short: "Snakebite", readiness: true },
  { key: "outbreak", label: "Outbreak readiness", short: "Outbreak", readiness: true },
];

function IncidentRow({ incident }: { incident: IncidentSummary }) {
  const cause = incident.likely_cause;
  return (
    <li>
      <Link to={`/incidents/${incident.id}`} className="block px-4 py-3 no-underline transition-colors hover:bg-raised">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityTag severity={incident.severity} />
          <DataBadge simulated={incident.is_simulated} />
          <span className="ml-auto text-sm">
            <LiveClock since={incident.first_signal_at} until={incident.closed_at} />
          </span>
        </div>
        <p className="mt-2 font-display text-base font-medium leading-snug text-navy">{incident.title}</p>
        <p className="mt-1 text-sm text-muted">
          {incident.total_ill} ill{incident.total_deaths > 0 ? `, ${incident.total_deaths} dead` : ""}
          {cause.source !== "none" ? `. Likely cause ${cause.source === "rule" ? "by rule" : "by model"}: ${cause.label.toLowerCase()}` : ""}
          {incident.status === "closed" ? ". Closed" : ""}
        </p>
      </Link>
    </li>
  );
}

export default function Command() {
  const summary = useApi<Summary>("/districts/summary", 30000);
  const list = useApi<IncidentList>("/incidents", 15000);
  const [mode, setMode] = useState<MapMode>("incidents");
  const [picked, setPicked] = useState<string | null>(null);
  if (list.data) syncServerTime(list.data.now);

  const incidents = list.data?.incidents ?? [];
  const open = incidents.filter((i) => i.status === "open");
  const pickedDistrict = summary.data?.districts.find((d) => d.district === picked) ?? null;

  return (
    <div>
      <PageHeader
        title="Command view"
        lead="Open incidents, each district's readiness to treat them, and the official alerts in force for Odisha"
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="What the map shows">
            {[false, true].map((readinessGroup) => (
              <div key={String(readinessGroup)} className="flex flex-wrap items-center gap-2">
                {readinessGroup && (
                  <span className="text-sm text-muted" aria-hidden>
                    Readiness
                  </span>
                )}
                {MODES.filter((m) => m.readiness === readinessGroup).map((m) => (
                  <button
                    key={m.key}
                    onClick={() => setMode(m.key)}
                    aria-pressed={mode === m.key}
                    aria-label={m.label}
                    className={`rounded-md border px-3 py-1 text-sm font-medium transition-colors ${
                      mode === m.key ? "border-navy bg-navy text-white" : "border-line-strong bg-card text-navy hover:border-navy-500 hover:bg-raised"
                    }`}
                  >
                    {m.short}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <LoadState loading={summary.loading && !summary.data} error={summary.data ? null : summary.error}>
            <DistrictMap
              districts={summary.data?.districts ?? []}
              incidents={mode === "incidents" ? incidents : []}
              mode={mode}
              height="clamp(320px, 100vw, min(64vh, 620px))"
              highlight={picked}
              onSelectDistrict={setPicked}
            />
          </LoadState>
          {/* The key runs as text, with the chips inline, so a link or a full stop never drifts off on its own. */}
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs leading-6 text-muted">
            {mode === "incidents" ? (
              <>
                <span>
                  <SeverityTag severity="critical" /> <SeverityTag severity="high" /> <SeverityTag severity="moderate" /> district shading by worst open incident
                </span>
                <span>
                  <DataBadge simulated /> dashed markers and outlines mean simulated
                </span>
              </>
            ) : mode === "history" ? (
              <span>
                <DataBadge simulated={false} /> darker districts had more outbreaks in the national weekly reports, 2024 to 2026. Point at a district for its
                count, or open <Link className="link" to="/history">History</Link>.
              </span>
            ) : (
              <span>
                <BandTag band="Ready" /> <BandTag band="Partly ready" /> <BandTag band="Not ready" /> score out of 100 from stock within reach, distance,
                support capacity and season. <DataBadge simulated /> stock
              </span>
            )}
            {mode !== "history" && (
              <span>
                <DataBadge simulated={false} /> boundaries, hospitals, outbreak history, official alerts
              </span>
            )}
          </div>
          {pickedDistrict && (
            <div className="rounded-lg border border-line bg-card px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-medium">{pickedDistrict.district}</h3>
                <Link className="link text-sm" to={`/readiness?district=${encodeURIComponent(pickedDistrict.district)}`}>
                  See the readiness breakdown
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <span>
                  {pickedDistrict.open_incidents} open incident{pickedDistrict.open_incidents === 1 ? "" : "s"}
                </span>
                {(summary.data?.hazards ?? []).map((h) => (
                  <span key={h.key} className="flex items-center gap-2">
                    {h.label}: <BandTag band={pickedDistrict.readiness[h.key]?.band ?? ""} score={pickedDistrict.readiness[h.key]?.score} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5">
          <Panel
            title="Incidents"
            aside={<span>{open.length} open</span>}
            bodyClassName=""
          >
            <LoadState loading={list.loading && !list.data} error={list.data ? null : list.error}>
              {incidents.length === 0 ? (
                <p className="px-4 py-5 text-sm text-muted">
                  No incidents are open. Send a test report from <Link className="link" to="/report">Report intake</Link> to see one open.
                </p>
              ) : (
                <ul className="divide-y divide-line">
                  {incidents.slice(0, 8).map((incident) => (
                    <IncidentRow key={incident.id} incident={incident} />
                  ))}
                </ul>
              )}
            </LoadState>
          </Panel>

          <section className="rounded-lg border border-line bg-card p-4">
            <h2 className="text-base font-medium">Replay: the Simulia hooch tragedy</h2>
            <p className="mt-1 text-sm text-muted">
              What happened in Balasore from 2 December 2026, beside what Sanket would have shown from the first three reports
            </p>
            <Link to="/replay" className="btn btn-accent mt-4 no-underline">
              <PlayCircle size={16} aria-hidden /> Open the replay
            </Link>
          </section>
        </div>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <OfficialAlertsPanel />
        <BriefingPanel />
      </div>
    </div>
  );
}
