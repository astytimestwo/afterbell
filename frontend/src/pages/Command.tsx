import { ArrowRight, ChevronRight, PanelRightClose, PanelRightOpen, PlayCircle, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BandTag, DataBadge, SeverityTag } from "../components/Badges";
import { BriefingPanel } from "../components/Briefing";
import { DistrictMap, HISTORY_FILLS, type MapMode } from "../components/DistrictMap";
import { LiveClock } from "../components/LiveClock";
import { OfficialAlertsPanel } from "../components/OfficialAlerts";
import { CountUp } from "../components/Focus";
import { LoadState } from "../components/Panel";
import { useApi } from "../lib/api";
import { syncServerTime, useNow } from "../lib/clock";
import { incidentTitle } from "../lib/incident";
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

/** What an operator acts on: people ill and dead, then tasks done and how many are overdue (in red, with the word). */
function StatusRow({ incident, tasks }: { incident: IncidentSummary; tasks: IncidentDetail["tasks"] | null }) {
  const now = useNow(30000);
  const done = tasks ? tasks.filter((t) => t.status === "done").length : null;
  const overdue = tasks && incident.status === "open" ? tasks.filter((t) => t.status !== "done" && new Date(t.due_at).getTime() < now).length : 0;
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[15px]">
      <span className="font-semibold text-ink">{tollLine(incident)}</span>
      {tasks && (
        <span className="text-muted">
          Tasks {done} of {tasks.length} done
          {overdue > 0 && <span className="font-semibold text-critical">, {overdue} overdue</span>}
        </span>
      )}
    </p>
  );
}

/** The incident that most needs attention, with its clock at wall size. */
function LeadIncident({ incident }: { incident: IncidentSummary }) {
  const detail = useApi<IncidentDetail>(`/incidents/${incident.id}`, 20000);
  const tasks = detail.data?.tasks ?? null;
  return (
    <section className="flex flex-col rounded-[14px] bg-card p-5 max-lg:order-1" aria-label="Most severe open incident">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityTag severity={incident.severity} />
        <DataBadge simulated={incident.is_simulated} />
      </div>
      <h2 className="mt-3 text-[19px] leading-6">{incidentTitle(incident.title, incident.is_simulated)}</h2>
      <div className="mt-3">
        <StatusRow incident={incident} tasks={tasks} />
      </div>
      <div className="mt-4">
        <LiveClock since={incident.first_signal_at} until={incident.closed_at} size="lg" />
      </div>
      <p className="mt-1 text-[13px] text-muted">since the first signal{incident.is_simulated ? " (simulated)" : ""}</p>
      <div className="mt-auto pt-4">
        <Link to={`/incidents/${incident.id}`} className="btn btn-primary w-full no-underline">
          Open the incident <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    </section>
  );
}

function IncidentRow({ incident }: { incident: IncidentSummary }) {
  const detail = useApi<IncidentDetail>(`/incidents/${incident.id}`, 30000);
  return (
    <li>
      <Link to={`/incidents/${incident.id}`} className="group relative block rounded-[10px] py-2.5 pl-3 pr-9 no-underline transition-colors hover:bg-raised">
        <ChevronRight size={18} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted transition-transform group-hover:translate-x-0.5" aria-hidden />
        <div className="flex flex-wrap items-center gap-2">
          <SeverityTag severity={incident.severity} />
          <DataBadge simulated={incident.is_simulated} />
          <span className="ml-auto">
            <LiveClock since={incident.first_signal_at} until={incident.closed_at} />
          </span>
        </div>
        <p className="mt-1.5 text-[15px] font-semibold leading-5 text-ink">{incidentTitle(incident.title, incident.is_simulated)}</p>
        <div className="mt-1">
          <StatusRow incident={incident} tasks={detail.data?.tasks ?? null} />
        </div>
        {incident.status === "closed" && <p className="text-[13px] text-muted">Closed</p>}
      </Link>
    </li>
  );
}

/** One figure in the strip under the map: the number, and beside it what it counts, whether it is real, and one short note. */
function Stat({ label, value, simulated, to, flag, note }: { label: string; value: ReactNode; simulated: boolean; to?: string; flag?: string; note?: string }) {
  const body = (
    <>
      <div className="min-w-0 text-[13px] leading-[18px]">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted">
          {label}
          <DataBadge simulated={simulated} />
        </span>
        {flag && <span className="mt-0.5 block font-semibold text-critical">{flag}</span>}
        {note && <span className="mt-0.5 block text-faint">{note}</span>}
      </div>
      <p className={`stat-value figure text-[38px] ${flag ? "text-critical" : "text-ink"}`}>{value}</p>
    </>
  );
  // The term comes first for screen readers; the number is drawn first.
  const row = "flex min-w-0 flex-row-reverse items-center justify-end gap-3";
  return to ? (
    <Link to={to} className={`${row} rounded no-underline hover:[&_dt>span:first-child]:text-ink`}>
      {body}
    </Link>
  ) : (
    <div className={row}>{body}</div>
  );
}

const SHORT_HAZARD: Record<string, string> = { methanol: "Methanol", snakebite: "Snakebite", outbreak: "Outbreak" };

const mostRate = (districts: DistrictSummary[]) =>
  Math.max(0, ...districts.map((d) => (d.population ? ((d.history?.outbreaks ?? 0) / d.population) * 100000 : 0)));

/** The key for the layer on show, small enough to sit in the sea off the map's south-east corner. */
function Legend({ mode, districts, mostOutbreaks, rate, onRate }: { mode: MapMode; districts: DistrictSummary[]; mostOutbreaks: number; rate: boolean; onRate: (rate: boolean) => void }) {
  const box = "flex flex-col gap-2 text-xs text-muted";
  if (mode === "incidents") {
    return (
      <div className={box}>
        <span>Worst open incident</span>
        <span className="flex flex-wrap gap-1.5">
          <SeverityTag severity="critical" />
          <SeverityTag severity="high" />
          <SeverityTag severity="moderate" />
        </span>
        <span className="flex items-center gap-2">
          <DataBadge simulated /> dotted ring
        </span>
      </div>
    );
  }
  if (mode === "history") {
    return (
      <div className={box}>
        {/* Raw counts favour big districts; per 100,000 people (Census 2011) evens that out. */}
        <span className="flex items-center justify-between gap-2">
          <span>Outbreaks since 2024</span>
          <DataBadge simulated={false} />
        </span>
        <span className="flex gap-1" role="group" aria-label="Count or rate">
          <button className="seg !px-2 !py-0.5 !text-xs" aria-pressed={!rate} onClick={() => onRate(false)}>
            Count
          </button>
          <button className="seg !px-2 !py-0.5 !text-xs" aria-pressed={rate} onClick={() => onRate(true)}>
            Per 100,000
          </button>
        </span>
        <span className="flex items-center gap-2">
          <span className="tabular text-ink">{rate ? "0" : "1"}</span>
          <span className="flex" aria-hidden>
            {HISTORY_FILLS.map((fill) => (
              <span key={fill} className="h-3 w-5 first:rounded-l-xs last:rounded-r-xs" style={{ backgroundColor: fill }} />
            ))}
          </span>
          <span className="tabular text-ink">{rate ? mostRate(districts).toFixed(1) : mostOutbreaks}</span>
        </span>
        <span className="text-faint">{rate ? "NCDC reports, Census 2011" : "NCDC weekly reports"}</span>
      </div>
    );
  }
  return (
    <div className={box}>
      <span className="flex items-center justify-between gap-2">
        <span>Score out of 100</span>
        <DataBadge simulated />
      </span>
      {BANDS.map(({ band, range }) => (
        <span key={band} className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <BandTag band={band} />
            <span className="tabular whitespace-nowrap text-faint">{range}</span>
          </span>
          <span className="tabular text-ink">{districts.filter((d) => d.readiness[mode]?.band === band).length}</span>
        </span>
      ))}
    </div>
  );
}

/** What a picked district shows: its incidents, its outbreak history and its three readiness bands. */
function Readout({ district, hazards, onClose, className }: { district: DistrictSummary; hazards: { key: string; label: string }[]; onClose: () => void; className: string }) {
  return (
    <div className={`relative text-sm ${className}`} aria-live="polite">
      <button className="absolute -right-1 -top-1 rounded p-1 text-muted hover:text-ink" onClick={onClose} aria-label={`Close ${district.district}`}>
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
  const columns = "lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_340px]";
  // The feed beside the map can be folded away for a full-width map. The choice is kept for the next visit.
  const [feedOpen, setFeedOpen] = useState(() => localStorage.getItem("sanket.feed") !== "closed");
  const toggleFeed = () =>
    setFeedOpen((was) => {
      localStorage.setItem("sanket.feed", was ? "closed" : "open");
      return !was;
    });

  const figures = (
    <>
      <Stat label="Open incidents" value={list.data ? <CountUp value={open.length} /> : "–"} simulated />
      <Stat label="Antidote units" value={antidote ? <CountUp value={antidote.units_statewide} /> : "–"} simulated to="/readiness" flag={antidote && antidote.units_statewide === 0 ? "Gap: none in Odisha" : undefined} />
      <Stat label="Alerts in force" value={inForce !== null ? <CountUp value={inForce} /> : "–"} simulated={false} />
      <Stat label="Outbreaks since 2024" value={summary.data ? <CountUp value={outbreaks} duration={1400} /> : "–"} simulated={false} to="/history" note={sameDay !== null ? `${sameDay}% reported same day` : undefined} />
    </>
  );

  return (
    <div>
      {/* The wall is the one instrument on the page: navy glass that fills the screen between the bar and the foot,
          the map on the left and three equal cards on the right. Below it, on paper, the official feed and the briefing. */}
      <div className={`night rise grid gap-3 rounded-[20px] p-3 lg:h-[calc(100vh-var(--chrome,96px)-32px)] lg:min-h-[600px] lg:grid-rows-[minmax(0,1fr)] ${feedOpen ? columns : ""}`}>
        <section className="flex min-w-0 flex-col max-lg:order-2 lg:min-h-0" aria-labelledby="wall-title">
          {/* The map is the wall. On a phone the title and one list of layers sit above it; from 768 px they float on the map instead. */}
          <div className="flex items-center justify-between gap-4 px-4 pt-3 md:p-0">
            <h1 id="wall-title" className="text-xl font-medium md:sr-only">
              Odisha
            </h1>
            <select className="field !w-auto !py-1 !text-sm md:hidden" aria-label="What the map shows" value={mode} onChange={(e) => setMode(e.target.value)}>
              {MODES.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex min-h-0 lg:flex-1">
          {/* From 1280 px the map is held by its height, so the width to its left is spare: the layers and the four figures live there. */}
          <div role="group" className="hidden w-[200px] shrink-0 flex-col justify-between gap-6 overflow-y-auto py-3 pl-3 xl:flex" aria-label="Map layers and state figures">
            <div role="group" aria-label="What the map shows">
              {MODES.filter((m) => !m.readiness).map((m) => (
                <button key={m.key} onClick={() => setMode(m.key)} aria-pressed={mode === m.key} className="layer">
                  {m.label}
                </button>
              ))}
              <p className="px-2.5 pb-1 pt-2.5 text-xs text-faint">Readiness</p>
              {MODES.filter((m) => m.readiness).map((m) => (
                <button key={m.key} onClick={() => setMode(m.key)} aria-pressed={mode === m.key} aria-label={m.label} className="layer">
                  {m.short}
                </button>
              ))}
            </div>
            {/* Numbers right-aligned in one slot, so the labels make a single column. */}
            <div className="flex flex-col gap-5 pb-1 pr-1 [&_.stat-value]:w-[60px] [&_.stat-value]:shrink-0 [&_.stat-value]:text-right">{figures}</div>
          </div>
          <div className="relative h-[min(80vw,520px)] min-w-0 flex-1 md:h-[560px] lg:h-auto">
            <div className="absolute inset-0 p-2">
              {/* The state is drawn as soon as its boundaries arrive; the layer's colours fade in when the figures do,
                  so the first view is never an empty slab with "Loading" in it. */}
              {summary.error && !summary.data ? (
                <LoadState loading={false} error={summary.error} />
              ) : (
                <DistrictMap
                  districts={districts}
                  incidents={mode === "incidents" ? incidents : []}
                  mode={mode}
                  historyMetric={rate ? "rate" : "count"}
                  height="100%"
                  highlight={picked}
                  onSelectDistrict={(name) => setParam("district", picked === name ? null : name)}
                />
              )}
            </div>

            {/* Below 1280 px the map is held by its width and the corners are tight: one compact picker in the empty north-west. */}
            <div className="plate absolute left-2 top-2 z-20 hidden p-1 md:block xl:hidden">
              <select className="field !w-auto !border-0 !bg-transparent !py-1 !text-sm" aria-label="What the map shows" value={mode} onChange={(e) => setMode(e.target.value)}>
                {MODES.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            {/* The south-east corner is the Bay of Bengal: the key goes there, or the district that was picked. */}
            <div className="plate absolute bottom-2 right-2 z-20 hidden w-[216px] p-3 md:block">
              {pickedDistrict ? (
                <Readout district={pickedDistrict} hazards={hazards} onClose={() => setParam("district", null)} className="" />
              ) : (
                <Legend mode={mode} districts={districts} mostOutbreaks={mostOutbreaks} rate={rate} onRate={setRate} />
              )}
            </div>

            {/* Wide screens: fold the feed away, or bring it back. With the feed folded, the lead incident stays on the wall as one line. */}
            <div className="absolute right-2 top-2 z-20 hidden items-center gap-2 lg:flex">
              {!feedOpen && lead && (
                <Link to={`/incidents/${lead.id}`} className="plate flex items-center gap-2 px-2 py-1 text-sm no-underline hover:text-ink">
                  <SeverityTag severity={lead.severity} />
                  <DataBadge simulated={lead.is_simulated} />
                  <LiveClock since={lead.first_signal_at} until={lead.closed_at} />
                  <ArrowRight size={16} aria-hidden className="text-muted" />
                </Link>
              )}
              <button
                className="plate p-1.5 text-muted hover:text-ink"
                onClick={toggleFeed}
                aria-expanded={feedOpen}
                aria-controls="wall-feed"
                aria-label={feedOpen ? "Hide the incident feed" : "Show the incident feed"}
                title={feedOpen ? "Hide the incident feed" : "Show the incident feed"}
              >
                {feedOpen ? <PanelRightClose size={16} aria-hidden /> : <PanelRightOpen size={16} aria-hidden />}
              </button>
            </div>
          </div>
          </div>

          <div className="space-y-3 px-4 pb-3 md:hidden">
            {pickedDistrict ? (
              <Readout district={pickedDistrict} hazards={hazards} onClose={() => setParam("district", null)} className="" />
            ) : (
              <Legend mode={mode} districts={districts} mostOutbreaks={mostOutbreaks} rate={rate} onRate={setRate} />
            )}
          </div>

          {/* Below 1280 px the four figures sit under one rule beneath the map. */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line px-4 py-3 md:grid-cols-4 lg:grid-cols-2 xl:hidden">{figures}</div>
        </section>

        {/* The feed: cards of equal height, each at least as tall as what it holds. On a narrow screen the lead incident goes above the map and the rest below it. */}
        <div id="wall-feed" className={`max-lg:contents lg:min-h-0 lg:gap-3 lg:[grid-auto-rows:minmax(min-content,1fr)] ${feedOpen ? "lg:grid" : "lg:hidden"}`}>
          <LoadState loading={list.loading && !list.data} error={list.data ? null : list.error}>
            {lead ? (
              <LeadIncident incident={lead} />
            ) : (
              <section className="rounded-[14px] bg-card p-5 max-lg:order-1">
                <h2 className="text-[19px] leading-6">No incidents are open</h2>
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
              <section className="flex flex-col rounded-[14px] bg-card max-lg:order-3" aria-labelledby="others-title">
                <header className="flex items-baseline justify-between gap-3 px-5 pb-1 pt-4">
                  <h2 id="others-title" className="text-[17px] leading-6">
                    {lead ? "Other incidents" : "Incidents"}
                  </h2>
                  <span className="text-[13px] text-muted">{othersOpen} open</span>
                </header>
                {/* On the wall the list scrolls inside its card, so a long feed never pushes the three cards out of step. */}
                <div className="px-2 pb-2 lg:relative lg:min-h-[76px] lg:flex-1">
                  <ul className="lg:absolute lg:inset-x-2 lg:inset-y-0 lg:overflow-y-auto lg:pb-2">
                    {others.map((incident) => (
                      <IncidentRow key={incident.id} incident={incident} />
                    ))}
                  </ul>
                </div>
              </section>
            )}
          </LoadState>

          <section className="flex flex-col rounded-[14px] bg-card p-5 max-lg:order-3">
            <h2 className="text-[17px] leading-6">Replay: the Simulia hooch tragedy</h2>
            <p className="mt-1 text-sm text-muted">Balasore, December 2026, beside what Afterbell would have shown</p>
            <div className="mt-auto pt-4">
              <Link to="/replay" className={`btn no-underline ${lead ? "btn-quiet" : "btn-accent"}`}>
                <PlayCircle size={16} aria-hidden /> Open the replay
              </Link>
            </div>
          </section>
        </div>
      </div>

      {/* Below the wall, folded: the official feed and the briefing, each one line until opened. */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2 lg:items-start">
        <OfficialAlertsPanel className="rise [--i:2]" />
        <BriefingPanel className="rise [--i:3]" />
      </div>
    </div>
  );
}
