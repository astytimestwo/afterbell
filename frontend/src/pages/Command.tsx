import { ArrowRight, PlayCircle, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BandTag, DataBadge, SeverityTag } from "../components/Badges";
import { BriefingPanel } from "../components/Briefing";
import { DistrictMap, type MapMode } from "../components/DistrictMap";
import { LiveClock } from "../components/LiveClock";
import { OfficialAlertsPanel } from "../components/OfficialAlerts";
import { LoadState, Panel } from "../components/Panel";
import { useApi } from "../lib/api";
import { syncServerTime } from "../lib/clock";
import { formatIst } from "../lib/time";
import type { DistrictSummary, IncidentSummary, OfficialAlerts } from "../lib/types";

type Summary = {
  districts: DistrictSummary[];
  hazards: { key: string; label: string }[];
  key_stock?: Record<string, { item: string; label: string; units_statewide: number; is_simulated: boolean }>;
  attribution?: string;
};
type IncidentList = { incidents: IncidentSummary[]; now: string };

// The three readiness layers sit under one "Readiness" label, so the five switches fit on one row.
const MODES: { key: MapMode; label: string; short: string; readiness: boolean }[] = [
  { key: "incidents", label: "Open incidents", short: "Open incidents", readiness: false },
  { key: "history", label: "Outbreak history", short: "Outbreak history", readiness: false },
  { key: "methanol", label: "Methanol readiness", short: "Methanol", readiness: true },
  { key: "snakebite", label: "Snakebite readiness", short: "Snakebite", readiness: true },
  { key: "outbreak", label: "Outbreak readiness", short: "Outbreak", readiness: true },
];

function causeLine(incident: IncidentSummary): string {
  const cause = incident.likely_cause;
  if (cause.source === "none") return "";
  return `Likely cause ${cause.source === "rule" ? "by rule" : "by model"}: ${cause.label.toLowerCase()}`;
}

function tollLine(incident: IncidentSummary): string {
  return `${incident.total_ill} ill${incident.total_deaths > 0 ? `, ${incident.total_deaths} dead` : ""}`;
}

/** The incident that most needs attention, with its clock at wall size. */
function LeadIncident({ incident }: { incident: IncidentSummary }) {
  return (
    <section className="rounded-lg border border-line-strong bg-card p-4 max-lg:order-1" aria-label="Most severe open incident">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityTag severity={incident.severity} />
        <DataBadge simulated={incident.is_simulated} />
        <span className="ml-auto text-xs text-muted">Most severe open incident</span>
      </div>
      <h2 className="mt-3 text-xl font-medium leading-snug">{incident.title}</h2>
      <div className="mt-4">
        <LiveClock since={incident.first_signal_at} until={incident.closed_at} size="lg" />
        <p className="mt-2 text-xs text-muted">since the first signal, {formatIst(incident.first_signal_at)}</p>
      </div>
      <p className="mt-4 text-base text-ink">{tollLine(incident)}</p>
      {causeLine(incident) && <p className="mt-1 text-sm text-muted">{causeLine(incident)}</p>}
      <Link to={`/incidents/${incident.id}`} className="btn btn-accent mt-4 w-full no-underline">
        Open the incident <ArrowRight size={16} aria-hidden />
      </Link>
    </section>
  );
}

function IncidentRow({ incident }: { incident: IncidentSummary }) {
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
        <p className="mt-2 font-display text-base font-medium leading-snug text-ink">{incident.title}</p>
        <p className="mt-1 text-sm text-muted">
          {tollLine(incident)}
          {causeLine(incident) ? `. ${causeLine(incident)}` : ""}
          {incident.status === "closed" ? ". Closed" : ""}
        </p>
      </Link>
    </li>
  );
}

/** One figure on the strip under the map: the number, what it counts, and whether it is real. */
function Stat({ label, value, detail, simulated, to, flag }: { label: string; value: ReactNode; detail: ReactNode; simulated: boolean; to?: string; flag?: string }) {
  const body = (
    <>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-2">
        <span className={`tabular font-display text-[28px] font-medium leading-8 ${flag ? "text-critical" : "text-ink"}`}>{value}</span>
        {flag && <span className="chip bg-critical-soft text-critical">{flag}</span>}
        <DataBadge simulated={simulated} />
      </dd>
      <dd className="mt-1 text-xs leading-4 text-faint">{detail}</dd>
    </>
  );
  return to ? (
    <Link to={to} className="block bg-paper px-4 py-3 no-underline transition-colors hover:bg-card">
      {body}
    </Link>
  ) : (
    <div className="bg-paper px-4 py-3">{body}</div>
  );
}

export default function Command() {
  const summary = useApi<Summary>("/districts/summary", 30000);
  const list = useApi<IncidentList>("/incidents", 15000);
  const alerts = useApi<OfficialAlerts>("/official-alerts", 120000);
  // The layer and the picked district live in the address, so a view of the wall can be linked to.
  const [params, setParams] = useSearchParams();
  const mode: MapMode = MODES.find((m) => m.key === params.get("layer"))?.key ?? "incidents";
  const picked = params.get("district");
  const setParam = (key: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const setMode = (next: MapMode) => setParam("layer", next === "incidents" ? null : next);
  if (list.data) syncServerTime(list.data.now);

  const incidents = list.data?.incidents ?? [];
  const open = incidents.filter((i) => i.status === "open");
  const lead = open[0] ?? null;
  const others = incidents.filter((i) => i.id !== lead?.id).slice(0, 6);
  const districts = summary.data?.districts ?? [];
  const pickedDistrict = districts.find((d) => d.district === picked) ?? null;
  const antidote = summary.data?.key_stock?.methanol;
  const outbreaks = districts.reduce((sum, d) => sum + (d.history?.outbreaks ?? 0), 0);
  const inForce = alerts.data ? alerts.data.odisha.filter((a) => a.active).length : null;
  const layer = MODES.find((m) => m.key === mode) ?? MODES[0];
  const bands = (band: string) => (layer.readiness ? districts.filter((d) => d.readiness[mode]?.band === band).length : 0);

  return (
    <div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* The wall: the map, its key, and the state's figures along the foot. */}
        <section className="min-w-0 rounded-lg border border-line max-lg:order-2" aria-labelledby="wall-title">
          <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-4 py-3">
            <h1 id="wall-title" className="text-xl font-medium">
              Odisha <span className="text-base font-normal text-muted">{layer.label.toLowerCase()}</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="What the map shows">
              {[false, true].map((readinessGroup) => (
                <div key={String(readinessGroup)} className="flex flex-wrap items-center gap-1">
                  {readinessGroup && (
                    <span className="mr-1 hidden text-sm text-muted sm:inline" aria-hidden>
                      Readiness
                    </span>
                  )}
                  {MODES.filter((m) => m.readiness === readinessGroup).map((m) => (
                    <button key={m.key} onClick={() => setMode(m.key)} aria-pressed={mode === m.key} aria-label={m.label} className="seg">
                      {m.short}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </header>

          <div className="relative p-2">
            <LoadState loading={summary.loading && !summary.data} error={summary.data ? null : summary.error}>
              <DistrictMap
                districts={districts}
                incidents={mode === "incidents" ? incidents : []}
                mode={mode}
                height="clamp(280px, min(calc(100vh - 372px), 80vw), 760px)"
                highlight={picked}
                onSelectDistrict={(name) => setParam("district", picked === name ? null : name)}
              />
            </LoadState>

            {pickedDistrict && (
              <div className="relative m-2 rounded-md border border-line-strong bg-paper/95 px-3 py-3 text-sm xl:absolute xl:left-3 xl:top-3 xl:m-0 xl:w-[250px]" aria-live="polite">
                <button className="absolute right-1 top-1 rounded p-1 text-muted hover:text-ink" onClick={() => setParam("district", null)} aria-label={`Close ${pickedDistrict.district}`}>
                  <X size={16} aria-hidden />
                </button>
                <h2 className="pr-6 text-base font-medium">{pickedDistrict.district}</h2>
                <p className="mt-1 text-muted">
                  {pickedDistrict.open_incidents} open incident{pickedDistrict.open_incidents === 1 ? "" : "s"}. {pickedDistrict.history?.outbreaks ?? 0} outbreaks on record, 2024 to
                  2026.
                </p>
                <ul className="mt-2 space-y-1">
                  {(summary.data?.hazards ?? []).map((h) => (
                    <li key={h.key} className="flex items-center justify-between gap-3">
                      <span className="text-muted">{h.label}</span>
                      <BandTag band={pickedDistrict.readiness[h.key]?.band ?? ""} score={pickedDistrict.readiness[h.key]?.score} />
                    </li>
                  ))}
                </ul>
                <Link className="link mt-3 inline-block" to={`/readiness?district=${encodeURIComponent(pickedDistrict.district)}`}>
                  See the readiness breakdown
                </Link>
              </div>
            )}

            {/* The key sits in the sea, bottom right, on wide screens, and under the map on narrow ones. */}
            <div className="m-2 space-y-2 rounded-md border border-line bg-paper/95 px-3 py-3 text-xs leading-5 text-muted xl:absolute xl:bottom-3 xl:right-3 xl:m-0 xl:w-[236px]">
              {mode === "incidents" ? (
                <>
                  <p>A district takes the colour of its worst open incident</p>
                  <p className="flex flex-wrap gap-1">
                    <SeverityTag severity="critical" /> <SeverityTag severity="high" /> <SeverityTag severity="moderate" />
                  </p>
                  <p>
                    <DataBadge simulated /> Dashed ring: a simulated incident
                  </p>
                </>
              ) : mode === "history" ? (
                <>
                  <p>
                    The number is the count of outbreaks in the national weekly reports, 2024 to 2026. Lighter means more, in five steps. More in{" "}
                    <Link className="link" to="/history">
                      History
                    </Link>
                  </p>
                  <p>
                    <DataBadge simulated={false} />
                  </p>
                </>
              ) : (
                <>
                  <p>The number is a score out of 100, from stock within reach, distance, support capacity and season</p>
                  <ul className="space-y-1">
                    {["Ready", "Partly ready", "Not ready"].map((band) => (
                      <li key={band} className="flex items-center justify-between gap-3">
                        <BandTag band={band} />
                        <span className="tabular text-ink">
                          {bands(band)} of {districts.length}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p>
                    <DataBadge simulated /> Stock figures
                  </p>
                </>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-px border-t border-line bg-line lg:grid-cols-4">
            <Stat label="Open incidents" value={list.data ? open.length : "–"} detail="From reports sent to the hub" simulated />
            <Stat
              label="Antidote units in Odisha"
              value={antidote ? antidote.units_statewide : "–"}
              detail="Fomepizole, for methanol poisoning"
              simulated
              to="/readiness"
              flag={antidote && antidote.units_statewide === 0 ? "Gap" : undefined}
            />
            <Stat
              label="Official alerts in force"
              value={inForce ?? "–"}
              detail={alerts.data ? (alerts.data.state === "live" ? "National alert feed, read live" : "National alert feed, stored copy") : "National alert feed"}
              simulated={false}
            />
            <Stat label="Outbreaks on record" value={summary.data ? outbreaks : "–"} detail="Odisha, national weekly reports, 2024 to 2026" simulated={false} to="/history" />
          </dl>
          <p className="border-t border-line px-4 py-2 text-xs leading-4 text-faint">
            Boundaries, hospital locations, outbreak history and official alerts are real. Incidents and stock are simulated.
            {summary.data?.attribution ? ` ${summary.data.attribution}.` : ""}
          </p>
        </section>

        {/* The feed: the incident that needs action first, then the rest, then the replay.
            On a narrow screen the lead incident goes above the map and the rest below it. */}
        <div className="max-lg:contents lg:space-y-4">
          <LoadState loading={list.loading && !list.data} error={list.data ? null : list.error}>
            {lead ? (
              <LeadIncident incident={lead} />
            ) : (
              <section className="rounded-lg border border-line bg-card p-4 max-lg:order-1">
                <h2 className="text-base font-medium">No incidents are open</h2>
                <p className="mt-1 text-sm text-muted">
                  Send a test report from{" "}
                  <Link className="link" to="/report">
                    Report intake
                  </Link>{" "}
                  to see one open.
                </p>
              </section>
            )}
            {others.length > 0 && (
              <Panel title={lead ? "Other incidents" : "Incidents"} aside={<span>{open.length} open</span>} bodyClassName="" className="max-lg:order-3">
                <ul className="divide-y divide-line">
                  {others.map((incident) => (
                    <IncidentRow key={incident.id} incident={incident} />
                  ))}
                </ul>
              </Panel>
            )}
          </LoadState>

          <section className="rounded-lg border border-line p-4 max-lg:order-3">
            <h2 className="text-base font-medium">Replay: the Simulia hooch tragedy</h2>
            <p className="mt-1 text-sm text-muted">What happened in Balasore from 2 December 2026, beside what Sanket would have shown from the first three reports</p>
            <Link to="/replay" className={`btn mt-4 no-underline ${lead ? "btn-quiet" : "btn-accent"}`}>
              <PlayCircle size={16} aria-hidden /> Open the replay
            </Link>
          </section>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start">
        <OfficialAlertsPanel />
        <BriefingPanel />
      </div>
    </div>
  );
}
