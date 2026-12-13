// The Simulia replay: what happened (real, sourced) beside what Afterbell would have
// shown (simulated reports run through the real pipeline). The whole replay is one
// response computed on the server, so it plays with no network after loading.
//
// The screen leads with one thing, the stage: the moment as a caption, where things stand on a small board, and the
// track. The full record of both tracks and the operator's incident page wait in folds below it.

import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { DataBadge, ModeChip, SeverityTag, SourceLink } from "../components/Badges";
import { CountUp, InfoTip, ReadingGroup } from "../components/Focus";
import { IncidentView } from "../components/IncidentView";
import { LoadState } from "../components/Panel";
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
const dayFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const SPEEDS = [
  { label: "Slow", ms: 3600 },
  { label: "Normal", ms: 2200 },
  { label: "Fast", ms: 1100 },
];

// The scrubber's thumb is 18 px wide, so its centre runs from 9 px to the width less 9 px; the lane marks use the same run.
const at = (i: number, n: number) => `calc(9px + (100% - 18px) * ${n > 1 ? i / (n - 1) : 0})`;

/** "Thu, 3 Dec, 06:22" as "Thu 3 Dec, 06:22". */
function scenarioTime(ms: number): string {
  return clockFormat.format(ms).replace(/^(\w+),/, "$1");
}

function simKindLine(frame: Frame): string {
  return frame.kind === "signal" ? "Simulated report" : `Simulated action${frame.actor ? `, ${frame.actor.toLowerCase()}` : ""}`;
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

function Sources({ sources }: { sources: { label: string; url: string }[] }) {
  return (
    <>
      {sources.map((source, i) => (
        <span key={source.url}>
          {i > 0 ? "; " : ""}
          <SourceLink href={source.url}>{source.label}</SourceLink>
        </span>
      ))}
    </>
  );
}

/** One square of the board on the stage: what it is, whether it is real, the state, and one line under it.
 *  When the state changes the square rings once in the signal colour. */
function BoardTile({ label, simulated, value, sub, alarm = false, quiet = false }: { label: string; simulated: boolean; value: ReactNode; sub: ReactNode; alarm?: boolean; quiet?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col rounded-[14px] p-4 ${alarm ? "bg-critical-soft" : "bg-card"}`}>
      <span className="text-[13px] leading-[18px] text-muted">{label}</span>
      <span className="mt-1.5">
        <DataBadge simulated={simulated} className="!h-5 !px-1.5 !text-[11px]" />
      </span>
      <p className={`mt-auto flex items-center gap-1.5 pt-3 text-[24px] font-[640] leading-7 [font-stretch:80%] ${alarm ? "text-critical" : quiet ? "text-faint" : "text-ink"}`}>
        {alarm && <TriangleAlert size={20} className="shrink-0" aria-hidden />}
        {value}
      </p>
      {/* Two lines kept for the line under the value, so the four values sit on one line per row whatever wraps. */}
      <p className="mt-1 min-h-[36px] text-[13px] leading-[18px] text-muted">{sub}</p>
    </div>
  );
}

/** The play controls, shared by the stage and the compact bar that follows the page down. */
function Transport({ playing, atEnd, atStart, onPlay, onStep, onRestart, compact = false }: { playing: boolean; atEnd: boolean; atStart: boolean; onPlay: () => void; onStep: (delta: number) => void; onRestart: () => void; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <button className={`btn btn-accent ${compact ? "btn-sm min-w-[88px]" : "min-w-[112px]"}`} onClick={onPlay}>
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
        {playing ? "Pause" : atEnd ? "Replay" : "Play"}
      </button>
      <button className={`btn btn-quiet !px-2.5 ${compact ? "btn-sm" : ""}`} onClick={() => onStep(-1)} disabled={atStart} aria-label="Previous step" title="Previous step">
        <ChevronLeft size={18} />
      </button>
      <button className={`btn btn-quiet !px-2.5 ${compact ? "btn-sm" : ""}`} onClick={() => onStep(1)} disabled={atEnd} aria-label="Next step" title="Next step">
        <ChevronRight size={18} />
      </button>
      {!compact && (
        <button className="btn btn-quiet !px-2.5" onClick={onRestart} aria-label="Restart the replay" title="Restart the replay">
          <RotateCcw size={18} />
        </button>
      )}
    </div>
  );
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
  const stageRef = useRef<HTMLElement>(null);
  const [stageInView, setStageInView] = useState(true);

  const steps = useMemo<Step[]>(() => {
    if (!data) return [];
    const merged: Step[] = [
      ...data.real_track.map((real) => ({ type: "real" as const, at: new Date(real.at).getTime(), real })),
      ...data.frames.map((frame) => ({ type: "sim" as const, at: new Date(frame.at).getTime(), frame })),
    ];
    return merged.sort((a, b) => a.at - b.at || (a.type === "real" ? -1 : 1));
  }, [data]);

  // A day label under the track wherever the day changes, so the uneven spread of the steps can be read.
  const dayMarks = useMemo(() => {
    const marks: { index: number; label: string }[] = [];
    steps.forEach((step, index) => {
      const label = dayFormat.format(step.at).replace(",", "");
      if (marks.length === 0 || marks[marks.length - 1].label !== label) marks.push({ index, label });
    });
    return marks;
  }, [steps]);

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

  // When the stage has scrolled out of view (to read a fold below), a compact bar keeps the controls at hand.
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setStageInView(entry.isIntersecting), { rootMargin: "-64px 0px 0px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [data]);

  const n = steps.length;
  const current = steps[Math.min(position, Math.max(0, n - 1))];
  const nowMs = current?.at ?? 0;
  const framesSoFar = data ? data.frames.filter((f) => new Date(f.at).getTime() <= nowMs) : [];
  const frame = framesSoFar[framesSoFar.length - 1] ?? null;
  const incident = frame?.incident ?? null;
  const simEndMs = data?.milestones.simulation_ends_at ? new Date(data.milestones.simulation_ends_at).getTime() : nowMs;
  const antidote = data?.milestones.real_antidote_arrival ?? null;
  const antidoteReached = antidote ? new Date(antidote.at).getTime() <= nowMs : false;
  const currentRealKey = current?.type === "real" ? current.real.key : null;
  const currentFrameIndex = current?.type === "sim" ? current.frame.index : null;
  const firstReportStep = steps.findIndex((s) => s.type === "sim");
  const atEnd = position >= n - 1;
  const recallTotal = incident?.recall.total ?? 0;
  const tasksDone = incident ? incident.tasks.filter((t) => t.status === "done").length : 0;

  const go = (next: number) => {
    setPlaying(false);
    setPosition(Math.max(0, Math.min(n - 1, next)));
  };
  const togglePlay = () => {
    if (atEnd) setPosition(0);
    setPlaying((v) => !v);
  };
  const transport = { playing, atEnd, atStart: position === 0, onPlay: togglePlay, onStep: (d: number) => go(position + d), onRestart: () => go(0) };
  const timeText = current ? (current.type === "real" && !current.real.time_known ? current.real.when : `${scenarioTime(nowMs)} IST`) : "";

  // A click on a lane jumps to the nearest step.
  const jumpFromLane = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (event.clientX - box.left - 9) / Math.max(1, box.width - 18);
    go(Math.round(Math.max(0, Math.min(1, share)) * (n - 1)));
  };

  return (
    <div>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && current && (
          <>
            <header className="rise mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-2 pt-2">
              <div>
                <h1 className="text-[32px] leading-[1.05] font-[640] sm:text-[40px]">{data.title}, replayed</h1>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[17px] leading-7 text-muted">
                  {data.subtitle}
                  {/* What the replay claims, and what it does not, one click away. */}
                  <InfoTip label="What this replay shows">{data.claim}</InfoTip>
                </p>
              </div>
              {/* As tall as the subtitle row with its "i" button, so the key sits level with it rather than below it. */}
              <p className="flex min-h-9 flex-wrap items-center gap-2 text-[13px] text-muted">
                <DataBadge simulated={false} /> news reports
                <DataBadge simulated className="ml-2" /> Afterbell&apos;s response
              </p>
            </header>

            {/* The stage: the one instrument on this page. */}
            <section ref={stageRef} className="night rise rounded-[20px] p-5 sm:p-7" style={{ ["--i" as string]: 1 } as CSSProperties} aria-label="Replay">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                <Transport {...transport} />
                <div className="flex items-center gap-4">
                  <span className="tabular whitespace-nowrap text-sm text-muted">
                    Step {position + 1} of {n}
                  </span>
                  <div className="flex gap-1" role="group" aria-label="Speed">
                    {SPEEDS.map((s, i) => (
                      <button key={s.label} className="seg !px-2.5 !py-1 !text-[13px]" aria-pressed={speed === i} onClick={() => setSpeed(i)}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
                {/* The moment. Re-keyed on every step, so each one arrives. */}
                <div key={position} className="min-w-0" aria-live="polite">
                  <p className="figure caption-in text-[40px] leading-[1] text-ink sm:text-[56px]">{timeText}</p>
                  {current.type === "real" ? (
                    <div className="caption-in mt-5" style={{ animationDelay: "90ms" }}>
                      <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                        <DataBadge simulated={false} />
                        What happened
                      </p>
                      <p className="mt-3 max-w-[40ch] text-[24px] leading-[33px] text-ink sm:text-[28px] sm:leading-[38px]">{current.real.text}</p>
                      <p className="mt-3 text-[13px] text-muted">
                        Source: <Sources sources={current.real.sources} />
                      </p>
                    </div>
                  ) : (
                    <div className="caption-in mt-5" style={{ animationDelay: "90ms" }}>
                      <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                        <DataBadge simulated />
                        With Afterbell. {simKindLine(current.frame)}
                      </p>
                      <p className="mt-3 max-w-[40ch] text-[24px] font-[620] leading-[33px] text-ink [font-stretch:87.5%] sm:text-[30px] sm:leading-[38px]">{current.frame.title}</p>
                      {current.frame.kind === "signal" && current.frame.info.text && (
                        <p className="mt-3 max-w-[62ch] text-[15px] leading-6 text-muted">&ldquo;{current.frame.info.text}&rdquo;</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Where things stand at this moment: four squares. */}
                <div className="grid auto-rows-fr grid-cols-2 gap-2.5 self-start" aria-label="Where things stand">
                  <BoardTile
                    label="Incident in Afterbell"
                    simulated
                    value={incident ? incident.severity_label : "Not opened"}
                    sub={incident ? `Suspected methanol. ${incident.total_ill} ill, ${incident.total_deaths} dead` : "No report received yet"}
                    quiet={!incident}
                  />
                  <BoardTile
                    label="Antidote stock in Odisha"
                    simulated
                    value={incident ? "0 units" : "Not checked"}
                    sub={incident ? "None in the state. Out-of-state request raised" : "Checked when an incident opens"}
                    alarm={Boolean(incident)}
                    quiet={!incident}
                  />
                  <BoardTile
                    label="Recall list"
                    simulated
                    value={recallTotal > 0 ? (
                      <>
                        <CountUp value={recallTotal} duration={700} /> people
                      </>
                    ) : (
                      "Empty"
                    )}
                    sub={
                      incident && recallTotal > 0
                        ? `Synthetic. ${incident.recall.by_status.contacted ?? 0} contacted, ${incident.recall.by_status.at_hospital ?? 0} at hospital`
                        : "Everyone who drank, including people with no symptoms yet"
                    }
                    quiet={recallTotal === 0}
                  />
                  <BoardTile
                    label="The antidote, in reality"
                    simulated={false}
                    value={antidoteReached ? "Brought in" : "Not in Odisha"}
                    sub={antidoteReached && antidote ? antidote.when : antidote ? <>Fomepizole. <Sources sources={antidote.sources} /></> : "Fomepizole was not in the state"}
                  />
                </div>
              </div>

              {/* The track: two lanes over one scrubber, a filled dot for each real event and a hatched square for each
                  simulated step, and one orange playhead across both. */}
              <div className="mt-8 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
                <span className="text-[13px] leading-5 text-muted">What happened</span>
                <div className="relative h-5 cursor-pointer" onClick={jumpFromLane} aria-hidden>
                  <span className="absolute inset-x-[9px] top-1/2 h-px -translate-y-1/2 bg-line" />
                  {steps.map((step, i) =>
                    step.type === "real" ? (
                      <span
                        key={`r${i}`}
                        className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[background-color,opacity] duration-300 ${i <= position ? "h-2.5 w-2.5 bg-ink" : "h-2.5 w-2.5 bg-faint opacity-50"}`}
                        style={{ left: at(i, n) }}
                      />
                    ) : null,
                  )}
                </div>
                <span className="text-[13px] leading-5 text-muted">With Afterbell</span>
                <div className="relative h-5 cursor-pointer" onClick={jumpFromLane} aria-hidden>
                  <span className="absolute inset-x-[9px] top-1/2 h-px -translate-y-1/2 bg-line" />
                  {steps.map((step, i) =>
                    step.type === "sim" ? (
                      <span
                        key={`s${i}`}
                        className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[3px] transition-[color,opacity] duration-300 ${i <= position ? "text-ink" : "text-faint opacity-50"}`}
                        style={{ left: at(i, n), background: "repeating-linear-gradient(135deg, currentColor 0 1.5px, transparent 1.5px 3.5px)", boxShadow: "inset 0 0 0 1.5px currentColor" }}
                      />
                    ) : null,
                  )}
                </div>
                <span className="self-start pt-7 text-[12px] leading-4 text-faint">One mark per step,
                  <br />
                  not to time scale</span>
                <div className="relative mt-2">
                  {/* The playhead slides from step to step across both lanes. */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -top-[50px] z-[1] h-[50px] w-0.5 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_12px_rgb(232_131_58/0.7)] transition-[left] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{ left: at(position, n) }}
                  />
                  <input
                    type="range"
                    min={0}
                    max={n - 1}
                    value={position}
                    onChange={(e) => go(Number(e.target.value))}
                    className="scrubber block"
                    style={{ "--p": `${n > 1 ? (position / (n - 1)) * 100 : 0}%` } as CSSProperties}
                    aria-label="Scrub through the replay"
                    aria-valuetext={`Step ${position + 1} of ${n}, ${timeText}`}
                  />
                  <div className="relative mt-1 h-4 text-[12px] leading-4 text-faint" aria-hidden>
                    {dayMarks.map((mark, k) => (
                      <span
                        key={mark.label}
                        className={`absolute whitespace-nowrap ${k === 0 ? "" : k === dayMarks.length - 1 ? "-translate-x-full" : "-translate-x-1/2 max-md:hidden"}`}
                        style={{ left: k === dayMarks.length - 1 ? `calc(${at(mark.index, n)} + 9px)` : k === 0 ? 0 : at(mark.index, n) }}
                      >
                        {mark.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* The reading, folded until asked for. */}
            <div className="mt-6 grid gap-4">
              <ReadingGroup
                className="rise"
                title="Both tracks in full"
                summary={`${data.real_track.length} real events from news reports, beside ${data.frames.length} simulated steps in Afterbell`}
                aside={
                  <>
                    <DataBadge simulated={false} />
                    <DataBadge simulated />
                  </>
                }
              >
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="min-w-0">
                    <h3 className="mb-2 flex items-center gap-2 text-[16px]">
                      What happened <DataBadge simulated={false} />
                    </h3>
                    <ol ref={realRef} className="relative">
                      {data.real_track.map((event) => {
                        const reached = new Date(event.at).getTime() <= nowMs;
                        const isCurrent = event.key === currentRealKey;
                        return (
                          <li
                            key={event.key}
                            data-current={isCurrent}
                            className={`rounded-r-[10px] border-l-[3px] px-3 py-3 transition-colors ${isCurrent ? "border-l-accent bg-accent-soft" : reached ? "border-l-ink" : "border-l-transparent"}`}
                          >
                            <p className="text-[13px] font-semibold text-ink">{event.when}</p>
                            <p className="mt-1 text-[15px] leading-[23px] text-ink">{event.text}</p>
                            <p className="mt-1 text-[13px] text-muted">
                              Source: <Sources sources={event.sources} />
                            </p>
                          </li>
                        );
                      })}
                    </ol>
                    <p className="mt-3 text-[13px] leading-5 text-muted">{data.death_count_note}</p>
                  </div>
                  <div className="min-w-0">
                    <h3 className="mb-2 flex items-center gap-2 text-[16px]">
                      With Afterbell <DataBadge simulated />
                    </h3>
                    <ol ref={simRef} className="relative">
                      {data.frames.map((f) => {
                        const reached = new Date(f.at).getTime() <= nowMs;
                        const isCurrent = f.index === currentFrameIndex;
                        return (
                          <li
                            key={f.index}
                            data-current={isCurrent}
                            className={`rounded-r-[10px] border-l-[3px] px-3 py-3 transition-colors ${isCurrent ? "border-l-accent bg-accent-soft" : reached ? "border-l-navy-500" : "border-l-transparent"}`}
                          >
                            <p className="text-[13px] text-muted">
                              <span className="font-semibold text-ink">Thu 3 Dec, {timeFormat.format(new Date(f.at))}</span> {simKindLine(f)}
                            </p>
                            <p className="mt-1 text-[15px] font-semibold leading-[22px] text-ink">{f.title}</p>
                            {f.kind === "signal" && f.info.text && (
                              <>
                                <p className="mt-2 rounded-[8px] bg-raised px-3 py-2 text-[14px] leading-[21px] text-ink">{f.info.text}</p>
                                {reached && f.info.read && (
                                  <p className="mt-2 text-[13px] leading-5 text-muted">
                                    Read by rules: {f.info.read.number_ill ?? "count not stated"} ill
                                    {f.info.read.deaths ? `, ${f.info.read.deaths} dead` : ""}, {f.info.read.exposure.replace(/_/g, " ")} exposure,{" "}
                                    {f.info.read.symptoms.join(", ").toLowerCase()}. Place: {f.info.read.place}.
                                  </p>
                                )}
                                {reached && f.info.rule && (
                                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
                                    {f.info.incident_created && <SeverityTag severity="critical" />}
                                    <span className="font-semibold text-ink">
                                      {f.info.incident_created ? `Rule fired: ${f.info.rule}. Incident opened.` : "Joined the open incident (neighbouring block, within 24 hours)."}
                                    </span>
                                  </p>
                                )}
                              </>
                            )}
                            {f.info.skipped && <p className="mt-1 text-[13px] text-muted">{f.info.skipped}</p>}
                          </li>
                        );
                      })}
                    </ol>
                    <p className="mt-3 text-[13px] leading-5 text-muted">{data.simulated_note}</p>
                  </div>
                </div>
              </ReadingGroup>

              <ReadingGroup
                className="rise"
                detached
                title="The incident page at this moment"
                summary={
                  incident
                    ? `${incident.severity_label}, ${incident.total_ill} ill, ${incident.total_deaths} dead. ${tasksDone} of ${incident.tasks.length} tasks done. What an operator would see.`
                    : "It opens with the first report, at 06:10 on 3 December."
                }
                aside={<DataBadge simulated />}
              >
                {incident ? (
                  <>
                    {nowMs > simEndMs && (
                      <p className="mb-4">
                        <ModeChip>The simulation ends at {timeFormat.format(simEndMs)} on 3 Dec. Shown as it stood then.</ModeChip>
                      </p>
                    )}
                    <IncidentView data={incident} replayNowMs={Math.min(nowMs, simEndMs)} capByAlert={data.cap_by_alert} signedOutHint={false} />
                  </>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <p className="text-[15px] text-muted">No incident yet.</p>
                    {firstReportStep >= 0 && (
                      <button className="btn btn-primary" onClick={() => go(firstReportStep)}>
                        Jump to the first report
                      </button>
                    )}
                  </div>
                )}
              </ReadingGroup>
            </div>

            {/* The compact bar: shown only while the stage is off screen. */}
            {!stageInView && (
              <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[1050] flex justify-center px-4 lg:bottom-12">
                <section
                  className="night pop pointer-events-auto flex w-full max-w-[640px] items-center gap-4 rounded-[14px] px-3 py-2 shadow-[0_18px_48px_rgb(20_33_61/0.35)]"
                  aria-label="Replay controls, compact"
                >
                  <Transport {...transport} compact />
                  <p className="figure min-w-0 flex-1 truncate text-[20px] leading-6 text-ink">{timeText}</p>
                  <span className="tabular hidden whitespace-nowrap text-[13px] text-muted sm:inline">
                    {position + 1} of {n}
                  </span>
                </section>
              </div>
            )}
          </>
        )}
      </LoadState>
    </div>
  );
}
