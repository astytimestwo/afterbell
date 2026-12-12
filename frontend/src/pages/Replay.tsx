// The Simulia replay: what happened (real, sourced) beside what Sanket would have
// shown (simulated reports run through the real pipeline). The whole replay is one
// response computed on the server, so it plays with no network after loading.

import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DataBadge, ModeChip, SeverityTag, SourceLink } from "../components/Badges";
import { IncidentView } from "../components/IncidentView";
import { LoadState, Panel } from "../components/Panel";
import { useApi } from "../lib/api";
import type { IncidentDetail } from "../lib/types";

type RealEvent = {
  key: string;
  at: string;
  when: string;
  time_known: boolean;
  text: string;
  sources: { label: string; url: string }[];
  highlight: string | null;
};

type Frame = {
  index: number;
  at: string;
  when: string;
  kind: "signal" | "task" | "recall" | "recall_status" | "alert_draft";
  title: string;
  actor: string | null;
  info: {
    text?: string;
    source_label?: string;
    read?: { place: string; number_ill: number | null; deaths: number | null; exposure: string; symptoms: string[] };
    rule?: string | null;
    matched?: string[];
    incident_created?: boolean;
    joined?: boolean;
    added?: number;
    skipped?: string;
  };
  incident: IncidentDetail | null;
};

type ReplayData = {
  title: string;
  subtitle: string;
  claim: string;
  simulated_note: string;
  death_count_note: string;
  real_track: RealEvent[];
  frames: Frame[];
  cap_by_alert: Record<string, string>;
  milestones: {
    first_report_at: string | null;
    gap_visible_at: string | null;
    alert_drafted_at: string | null;
    recall_total: number;
    simulation_ends_at: string | null;
    real_antidote_arrival: RealEvent | null;
    real_first_official_report: RealEvent | null;
  };
};

type Step = { type: "real"; at: number; real: RealEvent } | { type: "sim"; at: number; frame: Frame };

const clockFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
const timeFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const SPEEDS = [
  { label: "Slow", ms: 3600 },
  { label: "Normal", ms: 2200 },
  { label: "Fast", ms: 1100 },
];

function Tile({ label, value, detail, tone = "plain" }: { label: string; value: string; detail: string; tone?: "plain" | "alarm" | "quiet" }) {
  const tones = {
    plain: "border-line bg-card",
    alarm: "border-critical bg-critical-soft",
    quiet: "border-line bg-paper",
  };
  return (
    <div className={`rounded-md border px-3.5 py-3 ${tones[tone]}`}>
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-0.5 font-display text-lg font-semibold leading-tight ${tone === "alarm" ? "text-critical" : tone === "quiet" ? "text-muted" : "text-navy"}`}>{value}</p>
      <p className="mt-0.5 text-xs leading-snug text-muted">{detail}</p>
    </div>
  );
}

function scrollToCurrent(container: HTMLElement | null) {
  if (!container) return;
  const current = container.querySelector<HTMLElement>("[data-current='true']");
  if (!current) {
    container.scrollTop = 0;
    return;
  }
  container.scrollTop = Math.max(0, current.offsetTop - container.clientHeight / 2 + current.clientHeight / 2);
}

export default function Replay() {
  const { data, loading, error } = useApi<ReplayData>("/replay/simulia");
  // `?step=7` opens the replay at a given step, which helps when recording.
  const [position, setPosition] = useState(() => {
    const step = Number(new URLSearchParams(window.location.search).get("step"));
    return Number.isInteger(step) && step > 0 ? step - 1 : 0;
  });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const realRef = useRef<HTMLOListElement>(null);
  const simRef = useRef<HTMLOListElement>(null);

  const steps = useMemo<Step[]>(() => {
    if (!data) return [];
    const merged: Step[] = [
      ...data.real_track.map((real) => ({ type: "real" as const, at: new Date(real.at).getTime(), real })),
      ...data.frames.map((frame) => ({ type: "sim" as const, at: new Date(frame.at).getTime(), frame })),
    ];
    return merged.sort((a, b) => a.at - b.at || (a.type === "real" ? -1 : 1));
  }, [data]);

  useEffect(() => {
    if (!playing) return;
    if (position >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setPosition((p) => Math.min(p + 1, steps.length - 1)), SPEEDS[speed].ms);
    return () => window.clearTimeout(timer);
  }, [playing, position, steps.length, speed]);

  useEffect(() => {
    scrollToCurrent(realRef.current);
    scrollToCurrent(simRef.current);
  }, [position, data]);

  const current = steps[Math.min(position, Math.max(0, steps.length - 1))];
  const nowMs = current?.at ?? 0;
  const framesSoFar = data ? data.frames.filter((f) => new Date(f.at).getTime() <= nowMs) : [];
  const frame = framesSoFar[framesSoFar.length - 1] ?? null;
  const incident = frame?.incident ?? null;
  const simEndMs = data?.milestones.simulation_ends_at ? new Date(data.milestones.simulation_ends_at).getTime() : nowMs;
  const antidote = data?.milestones.real_antidote_arrival ?? null;
  const antidoteReached = antidote ? new Date(antidote.at).getTime() <= nowMs : false;
  const currentRealKey = current?.type === "real" ? current.real.key : null;
  const currentFrameIndex = current?.type === "sim" ? current.frame.index : null;

  const go = (next: number) => {
    setPlaying(false);
    setPosition(Math.max(0, Math.min(steps.length - 1, next)));
  };

  return (
    <div>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && current && (
          <div className="space-y-5">
            <header className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,560px)] xl:items-end">
              <div>
                <h1 className="text-2xl font-semibold sm:text-[28px]">Replay: {data.title.replace(/^The /, "the ")}</h1>
                <p className="mt-1 text-[15px] text-muted">{data.subtitle}. What happened, beside what Sanket would have shown from the first three reports.</p>
              </div>
              <p className="rounded-md border border-navy bg-card px-4 py-3 text-sm font-medium leading-relaxed text-navy" role="note">
                {data.claim}
              </p>
            </header>

            {/* Player: steps through both tracks in time order. */}
            <section className="sticky top-[27px] z-[900] rounded-md border border-line bg-card px-4 py-3 shadow-[0_6px_14px_-12px_rgba(20,33,61,0.5)]" aria-label="Replay controls">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="flex items-center gap-1.5">
                  <button
                    className="btn btn-accent min-w-[92px]"
                    onClick={() => {
                      if (position >= steps.length - 1) setPosition(0);
                      setPlaying((v) => !v);
                    }}
                  >
                    {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
                    {playing ? "Pause" : position >= steps.length - 1 ? "Replay" : "Play"}
                  </button>
                  <button className="btn btn-quiet !px-2" onClick={() => go(position - 1)} disabled={position === 0} aria-label="Previous step">
                    <ChevronLeft size={17} />
                  </button>
                  <button className="btn btn-quiet !px-2" onClick={() => go(position + 1)} disabled={position >= steps.length - 1} aria-label="Next step">
                    <ChevronRight size={17} />
                  </button>
                  <button className="btn btn-quiet !px-2" onClick={() => go(0)} aria-label="Back to the start">
                    <RotateCcw size={16} />
                  </button>
                </div>
                <div className="min-w-[220px] flex-1">
                  <input
                    type="range"
                    min={0}
                    max={steps.length - 1}
                    value={position}
                    onChange={(e) => go(Number(e.target.value))}
                    className="w-full accent-[#e8833a]"
                    aria-label="Scrub through the replay"
                    aria-valuetext={`Step ${position + 1} of ${steps.length}, ${clockFormat.format(nowMs)}`}
                  />
                  <div className="flex justify-between text-[11px] text-muted">
                    <span>{dayFormat.format(steps[0].at)}</span>
                    <span>
                      Step {position + 1} of {steps.length}
                    </span>
                    <span>{dayFormat.format(steps[steps.length - 1].at)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted">Scenario time</p>
                  <p className="tabular font-display text-xl font-semibold leading-tight text-navy">
                    {current.type === "real" && !current.real.time_known ? current.real.when : `${clockFormat.format(nowMs)} IST`}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-muted">
                  Speed
                  <select className="rounded border border-line-strong bg-card px-1.5 py-1 text-[13px] text-ink" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                    {SPEEDS.map((s, i) => (
                      <option key={s.label} value={i}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>

            {/* Where things stand at this moment of the replay. */}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Tile
                label="Incident in Sanket (simulation)"
                value={incident ? `${incident.severity_label}: suspected methanol` : "Not opened yet"}
                detail={
                  incident
                    ? `Opened ${timeFormat.format(new Date(incident.opened_at))} on 3 Dec by a rule. ${incident.signals.length} report${incident.signals.length === 1 ? "" : "s"} joined, ${incident.total_ill} ill, ${incident.total_deaths} dead.`
                    : "No report has reached the hub."
                }
                tone={incident ? "plain" : "quiet"}
              />
              <Tile
                label="Antidote stock in Odisha (simulated stock, real fact)"
                value={incident ? "0 units. None in the state" : "Not checked yet"}
                detail={
                  incident
                    ? `Visible on the readiness panel from ${timeFormat.format(new Date(data.milestones.gap_visible_at ?? incident.opened_at))} on 3 Dec, with an out-of-state request task.`
                    : "The readiness check runs when an incident opens."
                }
                tone={incident ? "alarm" : "quiet"}
              />
              <Tile
                label="Recall list (synthetic people)"
                value={incident && incident.recall.total > 0 ? `${incident.recall.total} people listed` : "Empty"}
                detail={
                  incident && incident.recall.total > 0
                    ? `${incident.recall.by_status.contacted ?? 0} contacted, ${incident.recall.by_status.at_hospital ?? 0} at hospital, ${incident.recall.by_status.not_contacted ?? 0} not yet contacted.`
                    : "Everyone who drank from the same source, including people who feel well."
                }
                tone={incident && incident.recall.total > 0 ? "plain" : "quiet"}
              />
              <Tile
                label="What happened: antidote (real)"
                value={antidoteReached ? "Brought in from outside the state" : "Not in Odisha"}
                detail={
                  antidoteReached && antidote
                    ? `${antidote.when}. Sources: ${antidote.sources.map((s) => s.label).join(", ")}.`
                    : "Fomepizole was not available in the state. Sources: OTV, New Indian Express."
                }
                tone={antidoteReached ? "plain" : "quiet"}
              />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="What happened" aside={<DataBadge simulated={false} />} bodyClassName="">
                <ol ref={realRef} className="relative max-h-[420px] divide-y divide-line overflow-auto">
                  {data.real_track.map((event) => {
                    const reached = new Date(event.at).getTime() <= nowMs;
                    const isCurrent = event.key === currentRealKey;
                    return (
                      <li
                        key={event.key}
                        data-current={isCurrent}
                        className={`border-l-[3px] px-4 py-3 ${isCurrent ? "border-l-accent bg-accent-soft" : reached ? "border-l-navy" : "border-l-transparent opacity-45"}`}
                      >
                        <p className="text-xs font-semibold text-navy">{event.when}</p>
                        <p className="mt-0.5 text-sm leading-snug text-ink">{event.text}</p>
                        <p className="mt-1 text-xs text-muted">
                          Source:{" "}
                          {event.sources.map((source, i) => (
                            <span key={source.url}>
                              {i > 0 ? "; " : ""}
                              <SourceLink href={source.url}>{source.label}</SourceLink>
                            </span>
                          ))}
                        </p>
                      </li>
                    );
                  })}
                </ol>
                <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{data.death_count_note}</p>
              </Panel>

              <Panel title="With Sanket (simulation)" aside={<DataBadge simulated />} bodyClassName="">
                <ol ref={simRef} className="relative max-h-[420px] divide-y divide-line overflow-auto">
                  {data.frames.map((f) => {
                    const reached = new Date(f.at).getTime() <= nowMs;
                    const isCurrent = f.index === currentFrameIndex;
                    return (
                      <li
                        key={f.index}
                        data-current={isCurrent}
                        className={`border-l-[3px] border-dashed px-4 py-3 ${isCurrent ? "border-l-accent bg-accent-soft" : reached ? "border-l-accent-ink" : "border-l-transparent opacity-45"}`}
                      >
                        <p className="text-xs font-semibold text-navy">
                          Thu 3 Dec, {timeFormat.format(new Date(f.at))}
                          <span className="ml-2 font-normal text-muted">
                            {f.kind === "signal" ? "Simulated report" : `Simulated action${f.actor ? `, ${f.actor.toLowerCase()}` : ""}`}
                          </span>
                        </p>
                        <p className="mt-0.5 text-sm font-medium leading-snug text-ink">{f.title}</p>
                        {f.kind === "signal" && f.info.text && (
                          <>
                            <p className="mt-1 border-l-2 border-line-strong pl-2.5 text-[13px] italic leading-snug text-ink">{f.info.text}</p>
                            {reached && f.info.read && (
                              <p className="mt-1.5 text-xs leading-snug text-muted">
                                Read by rules: {f.info.read.number_ill ?? "count not stated"} ill
                                {f.info.read.deaths ? `, ${f.info.read.deaths} dead` : ""}, {f.info.read.exposure.replace(/_/g, " ")} exposure,{" "}
                                {f.info.read.symptoms.join(", ").toLowerCase()}. Place: {f.info.read.place}.
                              </p>
                            )}
                            {reached && f.info.rule && (
                              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                                {f.info.incident_created && <SeverityTag severity="critical" />}
                                <span className="font-semibold text-navy">
                                  {f.info.incident_created ? `Rule fired: ${f.info.rule}. Incident opened.` : "Joined the open incident (neighbouring block, within 24 hours)."}
                                </span>
                              </p>
                            )}
                          </>
                        )}
                        {f.info.skipped && <p className="mt-1 text-xs text-muted">{f.info.skipped}</p>}
                      </li>
                    );
                  })}
                </ol>
                <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{data.simulated_note}</p>
              </Panel>
            </div>

            <section aria-label="The incident as the operator would see it">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">The incident page at this moment</h2>
                <DataBadge simulated />
                {incident && nowMs > simEndMs && <ModeChip>The simulation ends at {timeFormat.format(simEndMs)} on 3 Dec. Shown as it stood then.</ModeChip>}
              </div>
              {incident ? (
                <IncidentView data={incident} replayNowMs={Math.min(nowMs, simEndMs)} capByAlert={data.cap_by_alert} signedOutHint={false} />
              ) : (
                <p className="rounded-md border border-line bg-card px-4 py-6 text-sm text-muted">
                  No incident yet. Press Play, or step forward to 06:10 on 3 December, when the first simulated report arrives.
                </p>
              )}
            </section>
          </div>
        )}
      </LoadState>
    </div>
  );
}
