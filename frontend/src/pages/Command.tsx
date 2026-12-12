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

const MODES: { key: MapMode; label: string }[] = [
  { key: "incidents", label: "Open incidents" },
  { key: "history", label: "Outbreak history" },
  { key: "methanol", label: "Methanol readiness" },
  { key: "snakebite", label: "Snakebite readiness" },
  { key: "outbreak", label: "Outbreak readiness" },
];

function IncidentRow({ incident }: { incident: IncidentSummary }) {
  const cause = incident.likely_cause;
  return (
    <li>
      <Link to={`/incidents/${incident.id}`} className="block px-4 py-3 no-underline hover:bg-navy-50">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityTag severity={incident.severity} />
          <DataBadge simulated={incident.is_simulated} />
          <span className="ml-auto text-sm">
            <LiveClock since={incident.first_signal_at} until={incident.closed_at} />
          </span>
        </div>
        <p className="mt-1.5 font-display text-[15px] font-semibold leading-snug text-navy">{incident.title}</p>
        <p className="mt-0.5 text-[13px] text-muted">
          {incident.total_ill} ill{incident.total_deaths > 0 ? `, ${incident.total_deaths} dead` : ""}
          {cause.source !== "none" ? `. Likely cause: ${cause.label.toLowerCase()} (${cause.source === "rule" ? "rule" : "model"})` : ""}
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
        lead="Open incidents, how ready each district is to treat them, and the official alerts in force for Odisha."
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What the map shows">
            {MODES.map((m) => (
              <button
                key={m.key}
                onClick={() => setMode(m.key)}
                aria-pressed={mode === m.key}
                className={`rounded border px-2.5 py-1 text-[13px] font-medium ${
                  mode === m.key ? "border-navy bg-navy text-white" : "border-line-strong bg-card text-navy hover:border-navy-500"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <LoadState loading={summary.loading && !summary.data} error={summary.data ? null : summary.error}>
            <DistrictMap
              districts={summary.data?.districts ?? []}
              incidents={mode === "incidents" ? incidents : []}
              mode={mode}
              height="min(64vh, 620px)"
              highlight={picked}
              onSelectDistrict={setPicked}
            />
          </LoadState>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted">
            {mode === "incidents" ? (
              <>
                <span className="flex items-center gap-1.5">
                  <SeverityTag severity="critical" /> <SeverityTag severity="high" /> <SeverityTag severity="moderate" /> district shading by worst open incident
                </span>
                <span className="flex items-center gap-1.5">
                  <DataBadge simulated /> dashed markers and outlines mean simulated
                </span>
              </>
            ) : mode === "history" ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <DataBadge simulated={false} /> darker districts had more outbreaks in the national weekly reports, 2024 to 2026. Point at a district for its
                count, or open <Link className="link" to="/history">History</Link>.
              </span>
            ) : (
              <span className="flex flex-wrap items-center gap-1.5">
                <BandTag band="Ready" /> <BandTag band="Partly ready" /> <BandTag band="Not ready" /> score out of 100 from stock within reach, distance,
                support capacity and season. <DataBadge simulated /> stock
              </span>
            )}
            {mode !== "history" && (
              <span className="flex items-center gap-1.5">
                <DataBadge simulated={false} /> boundaries, hospitals, outbreak history, official alerts
              </span>
            )}
          </div>
          {pickedDistrict && (
            <div className="rounded-md border border-line bg-card px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{pickedDistrict.district}</h3>
                <Link className="link text-[13px]" to={`/readiness?district=${encodeURIComponent(pickedDistrict.district)}`}>
                  See the readiness breakdown
                </Link>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]">
                <span>
                  {pickedDistrict.open_incidents} open incident{pickedDistrict.open_incidents === 1 ? "" : "s"}
                </span>
                {(summary.data?.hazards ?? []).map((h) => (
                  <span key={h.key} className="flex items-center gap-1.5">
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

          <section className="rounded-md bg-navy p-4 text-white">
            <h2 className="text-[17px] font-semibold text-white">Replay: the Simulia hooch tragedy</h2>
            <p className="mt-1.5 text-sm text-navy-100">
              What happened in Balasore from 2 December 2026, beside what Sanket would have shown from the first three reports.
            </p>
            <Link to="/replay" className="btn btn-accent mt-3 no-underline">
              <PlayCircle size={16} aria-hidden /> Open the replay
            </Link>
          </section>
        </div>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <OfficialAlertsPanel />
        <BriefingPanel />
      </div>
    </div>
  );
}
