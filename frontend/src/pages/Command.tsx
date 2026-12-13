import { ArrowRight, PanelRightClose, PanelRightOpen, PlayCircle, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BandTag, DataBadge, SeverityTag } from "../components/Badges";
import { BriefingPanel } from "../components/Briefing";
import { DistrictMap, HISTORY_FILLS, type MapMode } from "../components/DistrictMap";
import { LiveClock } from "../components/LiveClock";
import { OfficialAlertsPanel } from "../components/OfficialAlerts";
import { LoadState, Panel } from "../components/Panel";
import { useApi } from "../lib/api";
import { syncServerTime } from "../lib/clock";
import type { DistrictSummary, IncidentDetail, IncidentSummary, OfficialAlerts } from "../lib/types";

type Summary = {
  districts: DistrictSummary[];
  hazards: { key: string; label: string }[];
  key_stock?: Record<string, { item: string; label: string; units_statewide: number; is_simulated: boolean }>;
  reporting_speed?: { with_both_dates: number; same_day: number; within_2_days: number };
};
type IncidentList = { incidents: IncidentSummary[]; now: string };

const MODES: { key: MapMode; label: string; short: string; readiness: boolean }[] = [
  { key: "incidents", label: "Open incidents", short: "Incidents", readiness: false },
  { key: "history", label: "Outbreak history", short: "History", readiness: false },
  { key: "methanol", label: "Methanol readiness", short: "Methanol", readiness: true },
  { key: "snakebite", label: "Snakebite readiness", short: "Snakebite", readiness: true },
  { key: "outbreak", label: "Outbreak readiness", short: "Outbreak", readiness: true },
];

// The same cut-offs the server uses to name a readiness band.
const BANDS = [
  { band: "Ready", range: "70+" },
  { band: "Partly ready", range: "40-69" },
  { band: "Not ready", range: "0-39" },
];

function tollLine(incident: IncidentSummary): string {
  return `${incident.total_ill} ill${incident.total_deaths > 0 ? `, ${incident.total_deaths} dead` : ""}`;
}

/** The incident that most needs attention, with its clock at wall size. */
function LeadIncident({ incident }: { incident: IncidentSummary }) {
  const detail = useApi<IncidentDetail>(`/incidents/${incident.id}`, 20000);
  const tasks = detail.data?.tasks ?? null;
  return (
    <section className="flex flex-col rounded-lg border border-line bg-card p-4 max-lg:order-1" aria-label="Most severe open incident">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityTag severity={incident.severity} />
        <DataBadge simulated={incident.is_simulated} />
      </div>
      <h2 className="mt-2 text-lg font-medium leading-snug">{incident.title}</h2>
      <div className="mt-2">
        <LiveClock since={incident.first_signal_at} until={incident.closed_at} size="lg" />
      </div>
      <p className="mt-1 text-xs text-muted">
        since the first signal. {tollLine(incident)}
        {tasks ? `. ${tasks.filter((t) => t.status === "done").length} of ${tasks.length} tasks done` : ""}
      </p>
      <div className="mt-auto pt-3">
        <Link to={`/incidents/${incident.id}`} className="btn btn-accent w-full no-underline">
          Open the incident <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </section>
  );
}

function IncidentRow({ incident }: { incident: IncidentSummary }) {
  return (
    <li>
      <Link to={`/incidents/${incident.id}`} className="block px-4 py-2 no-underline transition-colors hover:bg-raised">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityTag severity={incident.severity} />
          <DataBadge simulated={incident.is_simulated} />
          <span className="ml-auto text-sm">
            <LiveClock since={incident.first_signal_at} until={incident.closed_at} />
          </span>
        </div>
        <p className="mt-1 font-display text-sm font-medium leading-snug text-ink">{incident.title}</p>
        <p className="text-xs text-muted">
          {tollLine(incident)}
          {incident.status === "closed" ? ". Closed" : ""}
        </p>
      </Link>
    </li>
  );
}

/** One figure under the map: what it counts and whether it is real on one small line, the number alone under it. */
function Stat({ label, value, simulated, to, flag, note }: { label: string; value: ReactNode; simulated: boolean; to?: string; flag?: string; note?: string }) {
  const body = (
    <>
      <dt className="flex flex-col items-start gap-1 text-xs text-muted sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2">
        {label}
        <DataBadge simulated={simulated} />
      </dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className={`tabular font-display text-[28px] font-medium leading-8 ${flag ? "text-critical" : "text-ink"}`}>{value}</span>
        {flag && <span className="text-sm font-medium text-critical">{flag}</span>}
        {note && <span className="whitespace-nowrap text-xs text-muted">{note}</span>}
      </dd>
    </>
  );
  return to ? (
    <Link to={to} className="block rounded no-underline hover:[&_dt]:text-ink">
      {body}
    </Link>
  ) : (
    <div>{body}</div>
  );
}

const SHORT_HAZARD: Record<string, string> = { methanol: "Methanol", snakebite: "Snakebite", outbreak: "Outbreak" };

const mostRate = (districts: DistrictSummary[]) =>
  Math.max(0, ...districts.map((d) => (d.population ? ((d.history?.outbreaks ?? 0) / d.population) * 100000 : 0)));

/** The key for the layer on show, stacked to fit the narrow panel beside the map, or run on one line under it. */
function Legend({
  mode,
  districts,
  mostOutbreaks,
  stacked,
  rate,
  onRate,
}: {
  mode: MapMode;
  districts: DistrictSummary[];
  mostOutbreaks: number;
  stacked: boolean;
  rate: boolean;
  onRate: (rate: boolean) => void;
}) {
  const list = stacked ? "flex flex-col items-start gap-2" : "flex flex-wrap items-center gap-x-3 gap-y-2";
  if (mode === "incidents") {
    return (
      <div className={`${list} text-xs text-muted`}>
        <span>Worst open incident</span>
        <SeverityTag severity="critical" />
        <SeverityTag severity="high" />
        <SeverityTag severity="moderate" />
        <span className="flex items-center gap-2">
          <DataBadge simulated /> dotted ring
        </span>
      </div>
    );
  }
  if (mode === "history") {
    return (
      <div className={`${list} text-xs text-muted`}>
        {/* Raw counts favour big districts; per 100,000 people (Census 2011) evens that out. */}
        <span className="flex gap-1" role="group" aria-label="Count or rate">
          <button className="seg !px-2 !py-0.5 !text-xs" aria-pressed={!rate} onClick={() => onRate(false)}>
            Count
          </button>
          <button className="seg !px-2 !py-0.5 !text-xs" aria-pressed={rate} onClick={() => onRate(true)}>
            Per 100,000
          </button>
        </span>
        <span>{rate ? "Outbreaks since 2024 per 100,000 people" : "Outbreaks since 2024"}</span>
        <span className="flex items-center gap-2">
          <span className="tabular text-ink">{rate ? "0" : "1"}</span>
          <span className="flex" aria-hidden>
            {HISTORY_FILLS.map((fill) => (
              <span key={fill} className="h-3 w-5 first:rounded-l-xs last:rounded-r-xs" style={{ backgroundColor: fill }} />
            ))}
          </span>
          <span className="tabular text-ink">{rate ? mostRate(districts).toFixed(1) : mostOutbreaks}</span>
        </span>
        <span className="flex items-center gap-2">
          <DataBadge simulated={false} /> {rate ? "NCDC, Census 2011" : "NCDC"}
        </span>
      </div>
    );
  }
  return (
    <div className={`${list} text-xs text-muted`}>
      <span>Score out of 100</span>
      {BANDS.map(({ band, range }) => (
        <span key={band} className="flex w-full items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <BandTag band={band} />
            <span className="tabular whitespace-nowrap text-faint">{range}</span>
          </span>
          <span className="tabular text-ink">{districts.filter((d) => d.readiness[mode]?.band === band).length}</span>
        </span>
      ))}
      <span className="flex items-center gap-2">
        <DataBadge simulated /> stock
      </span>
    </div>
  );
}

/** What a picked district shows: its incidents, its outbreak history and its three readiness bands. */
function Readout({ district, hazards, onClose, className }: { district: DistrictSummary; hazards: { key: string; label: string }[]; onClose: () => void; className: string }) {
  return (
    <div className={`relative rounded-md border border-line-strong bg-paper p-3 text-sm ${className}`} aria-live="polite">
      <button className="absolute right-1 top-1 rounded p-1 text-muted hover:text-ink" onClick={onClose} aria-label={`Close ${district.district}`}>
        <X size={16} aria-hidden />
      </button>
      <h2 className="pr-6 text-base font-medium">{district.district}</h2>
      <p className="mt-1 text-xs text-muted">
        {district.open_incidents} open, {district.history?.outbreaks ?? 0} outbreaks since 2024
      </p>
      <ul className="mt-2 space-y-1">
        {hazards.map((h) => (
          <li key={h.key} className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">{SHORT_HAZARD[h.key] ?? h.label}</span>
            <BandTag band={district.readiness[h.key]?.band ?? ""} score={district.readiness[h.key]?.score} />
          </li>
        ))}
      </ul>
      <Link className="link mt-2 inline-block text-xs" to={`/readiness?district=${encodeURIComponent(district.district)}`}>
        Readiness breakdown
      </Link>
    </div>
  );
}

export default function Command() {
  const summary = useApi<Summary>("/districts/summary", 30000);
  const list = useApi<IncidentList>("/incidents", 15000);
  const alerts = useApi<OfficialAlerts>("/official-alerts", 120000);
  // The layer and the picked district live in the address, so a view of the wall can be linked to.
  const [params, setParams] = useSearchParams();
  const layer = MODES.find((m) => m.key === params.get("layer")) ?? MODES[0];
  const mode = layer.key;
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
  const setMode = (next: string) => setParam("layer", next === "incidents" ? null : next);
  const rate = params.get("per") === "100k";
  const setRate = (next: boolean) => setParam("per", next ? "100k" : null);
  if (list.data) syncServerTime(list.data.now);

  const incidents = list.data?.incidents ?? [];
  const open = incidents.filter((i) => i.status === "open");
  const lead = open[0] ?? null;
  const others = incidents.filter((i) => i.id !== lead?.id).slice(0, 6);
  const othersOpen = others.filter((i) => i.status === "open").length;
  const districts = summary.data?.districts ?? [];
  const hazards = summary.data?.hazards ?? [];
  const pickedDistrict = districts.find((d) => d.district === picked) ?? null;
  const antidote = summary.data?.key_stock?.methanol;
  const speed = summary.data?.reporting_speed;
  const sameDay = speed && speed.with_both_dates ? Math.round((speed.same_day / speed.with_both_dates) * 100) : null;
  const outbreaks = districts.reduce((sum, d) => sum + (d.history?.outbreaks ?? 0), 0);
  const mostOutbreaks = Math.max(0, ...districts.map((d) => d.history?.outbreaks ?? 0));
  const inForce = alerts.data ? alerts.data.odisha.filter((a) => a.active).length : null;
  const columns = "lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]";
  // The feed beside the map can be folded away for a full-width map. The choice is kept for the next visit.
  const [feedOpen, setFeedOpen] = useState(() => localStorage.getItem("sanket.feed") !== "closed");
  const toggleFeed = () =>
    setFeedOpen((was) => {
      localStorage.setItem("sanket.feed", was ? "closed" : "open");
      return !was;
    });

  return (
    <div>
      {/* The wall fills the screen between the bar and the foot: the map on the left, three equal cards on the right. */}
      <div className={`grid gap-4 lg:h-[calc(100vh-var(--chrome,96px)-32px)] lg:min-h-[600px] lg:grid-rows-[minmax(0,1fr)] ${feedOpen ? columns : ""}`}>
        <section className="flex min-w-0 flex-col rounded-lg border border-line max-lg:order-2 lg:min-h-0" aria-labelledby="wall-title">
          {/* Below 1280 px: the title and one list of layers above the map, so the map keeps its width. */}
          <div className="flex items-center justify-between gap-4 px-4 pt-3 xl:hidden">
            <h1 className="text-xl font-medium">Odisha</h1>
            <select className="field !w-auto !py-1 !text-sm" aria-label="What the map shows" value={mode} onChange={(e) => setMode(e.target.value)}>
              {MODES.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-h-0 flex-1">
            {/* Wide screens: the layers and their key in a slim panel beside the map, like a map's layer list. */}
            <aside className="hidden w-[224px] shrink-0 flex-col gap-5 overflow-y-auto p-4 xl:flex" aria-label="Map layers">
              <h1 id="wall-title" className="text-xl font-medium">
                Odisha
              </h1>
              <div className="space-y-1" role="group" aria-label="What the map shows">
                {MODES.filter((m) => !m.readiness).map((m) => (
                  <button key={m.key} onClick={() => setMode(m.key)} aria-pressed={mode === m.key} className="layer">
                    {m.label}
                  </button>
                ))}
                <p className="px-2.5 pb-1 pt-3 text-xs text-faint">Readiness</p>
                {MODES.filter((m) => m.readiness).map((m) => (
                  <button key={m.key} onClick={() => setMode(m.key)} aria-pressed={mode === m.key} aria-label={m.label} className="layer">
                    {m.short}
                  </button>
                ))}
              </div>
              <div className="px-2.5">
                <Legend mode={mode} districts={districts} mostOutbreaks={mostOutbreaks} stacked rate={rate} onRate={setRate} />
              </div>
              {pickedDistrict && <Readout district={pickedDistrict} hazards={hazards} onClose={() => setParam("district", null)} className="mt-auto" />}
            </aside>

            <div className="relative h-[min(80vw,520px)] min-w-0 flex-1 lg:h-auto">
              {/* Wide screens: fold the feed away, or bring it back. With the feed folded, the lead incident stays on the wall as one line. */}
              <div className="absolute right-3 top-3 z-20 hidden items-center gap-2 lg:flex">
                {!feedOpen && lead && (
                  <Link to={`/incidents/${lead.id}`} className="flex items-center gap-2 rounded-md border border-line-strong bg-paper px-2 py-1 text-sm no-underline hover:border-ink">
                    <SeverityTag severity={lead.severity} />
                    <DataBadge simulated={lead.is_simulated} />
                    <LiveClock since={lead.first_signal_at} until={lead.closed_at} />
                    <ArrowRight size={16} aria-hidden className="text-muted" />
                  </Link>
                )}
                <button
                  className="rounded-md border border-line-strong bg-paper p-1.5 text-muted hover:border-ink hover:text-ink"
                  onClick={toggleFeed}
                  aria-expanded={feedOpen}
                  aria-controls="wall-feed"
                  aria-label={feedOpen ? "Hide the incident feed" : "Show the incident feed"}
                  title={feedOpen ? "Hide the incident feed" : "Show the incident feed"}
                >
                  {feedOpen ? <PanelRightClose size={16} aria-hidden /> : <PanelRightOpen size={16} aria-hidden />}
                </button>
              </div>
              <div className="absolute inset-0 p-2">
                <LoadState loading={summary.loading && !summary.data} error={summary.data ? null : summary.error}>
                  <DistrictMap
                    districts={districts}
                    incidents={mode === "incidents" ? incidents : []}
                    mode={mode}
                    historyMetric={rate ? "rate" : "count"}
                    height="100%"
                    highlight={picked}
                    onSelectDistrict={(name) => setParam("district", picked === name ? null : name)}
                  />
                </LoadState>
              </div>
            </div>
          </div>

          <div className="space-y-3 px-4 pb-3 xl:hidden">
            <Legend mode={mode} districts={districts} mostOutbreaks={mostOutbreaks} stacked={false} rate={rate} onRate={setRate} />
            {pickedDistrict && <Readout district={pickedDistrict} hazards={hazards} onClose={() => setParam("district", null)} className="" />}
          </div>

          {/* Under one rule: the state's four figures, and nothing else. */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-line px-4 py-3 md:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            <Stat label="Open incidents" value={list.data ? open.length : "–"} simulated />
            <Stat label="Antidote in Odisha" value={antidote ? antidote.units_statewide : "–"} simulated to="/readiness" flag={antidote && antidote.units_statewide === 0 ? "Gap" : undefined} />
            <Stat label="Alerts in force" value={inForce ?? "–"} simulated={false} />
            <Stat
              label="Outbreaks since 2024"
              value={summary.data ? outbreaks : "–"}
              simulated={false}
              to="/history"
              note={sameDay !== null ? `${sameDay}% reported same day` : undefined}
            />
          </dl>
        </section>

        {/* The feed: cards of equal height, each at least as tall as what it holds. On a narrow screen the lead incident goes above the map and the rest below it. */}
        <div id="wall-feed" className={`max-lg:contents lg:min-h-0 lg:gap-4 lg:[grid-auto-rows:minmax(min-content,1fr)] ${feedOpen ? "lg:grid" : "lg:hidden"}`}>
          <LoadState loading={list.loading && !list.data} error={list.data ? null : list.error}>
            {lead ? (
              <LeadIncident incident={lead} />
            ) : (
              <section className="rounded-lg border border-line bg-card p-4 max-lg:order-1">
                <h2 className="text-base font-medium">No incidents are open</h2>
                <p className="mt-1 text-sm text-muted">
                  Send a test report from{" "}
                  <Link className="link" to="/report">
                    Reports
                  </Link>{" "}
                  to see one open.
                </p>
              </section>
            )}
            {others.length > 0 && (
              <Panel
                title={lead ? "Other incidents" : "Incidents"}
                aside={<span>{othersOpen} open</span>}
                className="flex flex-col max-lg:order-3"
                bodyClassName="pb-2 lg:relative lg:min-h-[76px] lg:flex-1"
              >
                {/* On the wall the list scrolls inside its card, so a long feed never pushes the three cards out of step. */}
                <ul className="lg:absolute lg:inset-0 lg:overflow-y-auto">
                  {others.map((incident) => (
                    <IncidentRow key={incident.id} incident={incident} />
                  ))}
                </ul>
              </Panel>
            )}
          </LoadState>

          <section className="flex flex-col rounded-lg border border-line bg-card p-4 max-lg:order-3">
            <h2 className="text-base font-medium">Replay: the Simulia hooch tragedy</h2>
            <p className="mt-1 text-sm text-muted">Balasore, December 2026: what happened, beside what Sanket would have shown</p>
            <div className="mt-auto pt-3">
              <Link to="/replay" className={`btn no-underline ${lead ? "btn-quiet" : "btn-accent"}`}>
                <PlayCircle size={16} aria-hidden /> Open the replay
              </Link>
            </div>
          </section>
        </div>
      </div>

      <div className={`mt-4 grid gap-4 lg:items-start ${columns}`}>
        <OfficialAlertsPanel />
        <BriefingPanel />
      </div>
    </div>
  );
}
