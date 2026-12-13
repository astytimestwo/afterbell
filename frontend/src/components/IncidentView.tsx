// The incident page body. The live incident page and the Simulia replay both render
// this component, so the replay shows exactly what an operator would see.
//
// Focused: one navy instrument at the top (what, where, how bad, the clock and its stages), one slim row that says why
// Afterbell flagged it (the reasons fold open on request), then tabs with one panel at a time. Tasks come first; the recall
// list, the public alert, readiness, the reports and the timed record wait behind their tabs.

import { Check, Download, FileText, MapPin } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useNow } from "../lib/clock";
import { incidentTitle } from "../lib/incident";
import { formatIst, formatIstTime, formatMinutes } from "../lib/time";
import type { AlertDraft, ClockStage, IncidentDetail, LikelyCause, RecallPerson, TaskItem } from "../lib/types";
import { DataBadge, ModeChip, SeverityTag, SourceLink } from "./Badges";
import { CountUp, InfoTip, ReadingGroup, TabPanel, Tabs } from "./Focus";
import { LiveClock } from "./LiveClock";
import { Panel } from "./Panel";
import { ReadinessPanel } from "./ReadinessPanel";

export type IncidentActions = {
  onTask: (taskId: number, done: boolean) => void;
  onAddRecall: (count: number) => void;
  onRecallStatus: (personId: number, status: RecallPerson["contact_status"]) => void;
  onDraftAlert: () => void;
  onApproveAlert: (alertId: string) => void;
  onClose: (confirmedCause: string) => void;
  busy: boolean;
};

const CONTACT_LABELS: Record<RecallPerson["contact_status"], string> = {
  not_contacted: "Not contacted",
  contacted: "Contacted",
  at_hospital: "At hospital",
  unreachable: "Unreachable",
};

const CAUSES = [
  ["toxic_exposure", "Methanol or other toxic exposure"],
  ["food_poisoning", "Food poisoning"],
  ["diarrhoeal_waterborne", "Diarrhoeal or water-borne illness"],
  ["viral_hepatitis", "Viral hepatitis or jaundice"],
  ["typhoid", "Typhoid"],
  ["mosquito_borne", "Mosquito-borne illness"],
  ["scrub_typhus_lepto", "Scrub typhus or leptospirosis"],
  ["rash_illness", "Rash illness"],
  ["encephalitis", "Encephalitis"],
  ["snakebite", "Snakebite"],
  ["other_unknown_fever", "Other or unknown"],
];

/** The stagger index for the kit's entrance and bar animations. */
const stagger = (i: number) => ({ ["--i" as string]: i }) as CSSProperties;

function placeLine(d: IncidentDetail): string {
  const parts = [d.block ? `${d.block} block` : null, d.district ? `${d.district} district` : null].filter(Boolean);
  return parts.join(", ") || "Place not stated";
}

function causeSource(cause: LikelyCause): string {
  return cause.source === "rule" ? "Set by a rule" : cause.source === "model" ? `Cause model: ${cause.backend}` : "No suggestion";
}

/** "Due in 8 min (16:27)" or "Overdue by 22 min (15:57)". Minutes round up, so the words always agree with the overdue
 *  mark: a task whose time has passed never reads "due in 0 min". On a closed incident it only says when it was due. */
function dueText(dueIso: string, nowMs: number, closed: boolean): string {
  const time = formatIstTime(dueIso);
  if (closed) return `Not done, due ${time}`;
  const diff = new Date(dueIso).getTime() - nowMs;
  const minutes = formatMinutes(Math.max(1, Math.ceil(Math.abs(diff) / 60000)));
  return diff < 0 ? `Overdue by ${minutes} (${time})` : `Due in ${minutes} (${time})`;
}

/** A figure in the instrument: the number in the condensed cut, what it counts under it. The term comes first for screen readers. */
function HeaderFigure({ label, value, tone = "text-ink" }: { label: string; value: number; tone?: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="mt-1.5 text-[13px] leading-[18px] text-muted">{label}</dt>
      <dd className={`figure text-[34px] ${tone}`}>
        <CountUp value={value} />
      </dd>
    </div>
  );
}

/** The clock as a track of stages: when each step happened, and how long after the first signal. */
function ClockTrack({ clock }: { clock: ClockStage[] }) {
  const nextIndex = clock.findIndex((stage) => !stage.at);
  return (
    <ol className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-5 xl:grid-cols-10 xl:gap-x-3" aria-label="Incident clock stages">
      {clock.map((stage, index) => {
        const reached = Boolean(stage.at);
        // The first stage not yet reached is the one to act on, so it alone is marked in orange.
        const next = index === nextIndex;
        return (
          <li key={stage.stage} className="relative pt-3">
            <span aria-hidden className={`absolute inset-x-0 top-0 h-[3px] ${next ? "bg-accent" : "bg-line"}`} />
            {/* A reached stage's rule draws itself in over the track, the first time it shows. */}
            {reached && <span aria-hidden className="draw absolute inset-x-0 top-0 h-[3px] bg-ink" style={stagger(index)} />}
            <p className={`text-[13px] leading-[18px] ${reached || next ? "font-medium text-ink" : "text-muted"}`}>{stage.label}</p>
            {reached ? (
              <p className="tabular mt-1 text-[13px] leading-[18px] text-ink">
                {formatIstTime(stage.at)}
                <span className="ml-1.5 text-faint">{index === 0 ? "start" : `+${formatMinutes(stage.minutes_from_first_signal)}`}</span>
              </p>
            ) : (
              <p className={`mt-1 text-[13px] leading-[18px] ${next ? "font-semibold text-accent-ink" : "text-faint"}`}>{next ? "Next" : "Not yet"}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The title row of a tab's panel: a heading, its badges beside it, and anything that belongs on the right. */
function TabHead({ title, badges, right }: { title: ReactNode; badges?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-xl leading-7">{title}</h2>
        {badges}
      </div>
      {right && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">{right}</div>}
    </div>
  );
}

/** Source links inside an InfoTip, one to a line. (The tip itself draws its links in paper on the ink ground.) */
function TipLinks({ sources }: { sources: { label: string; url: string }[] }) {
  return (
    <span className="block space-y-1.5">
      {sources.map((source) => (
        <span key={source.url} className="block">
          <SourceLink href={source.url}>{source.label}</SourceLink>
        </span>
      ))}
    </span>
  );
}

/** Why Afterbell flagged it, in one row: the rule and the likely cause, each with its chip. The reasons fold open below. */
function WhyRow({ data }: { data: IncidentDetail }) {
  const cause = data.likely_cause;
  const [open, setOpen] = useState(false);
  // Counts the openings, so the probability bars draw themselves each time the reasons are opened.
  const [openings, setOpenings] = useState(0);
  return (
    <ReadingGroup
      variant="inline"
      level={2}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setOpenings((n) => n + 1);
      }}
      title={
        <span className="flex flex-wrap items-center gap-x-8 gap-y-2 font-normal">
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted">Flagged by a rule:</span>
            <span className="font-semibold text-ink">{data.flag.label}</span>
            <ModeChip>{data.flag.basis}</ModeChip>
          </span>
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-muted">Likely cause:</span>
            <span className="font-semibold text-ink">{cause.label}</span>
            <ModeChip>{causeSource(cause)}</ModeChip>
          </span>
        </span>
      }
      aside={<span className="text-sm font-semibold text-ink">Why</span>}
    >
      <div className="grid gap-x-12 gap-y-6 pb-2 pt-3 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold leading-[22px]">Rule</h3>
          <p className="mt-1 max-w-[68ch] text-sm leading-[21px] text-muted">{data.flag.rule_text}</p>
          <ul className="mt-3 space-y-1.5">
            {data.flag.matched.map((line) => (
              <li key={line} className="flex gap-2 text-sm leading-[21px] text-ink">
                <Check size={16} className="mt-[2.5px] shrink-0 text-muted" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {(data.flag.totals ?? data.flag.facts).map((fact) => (
              <div key={fact.label} className="min-w-0">
                <dt className="text-[13px] leading-[18px] text-muted">{fact.label}</dt>
                <dd className="text-[15px] font-semibold leading-[22px] text-ink">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold leading-[22px]">Likely cause</h3>
          {cause.detail && <p className="mt-1 max-w-[68ch] text-sm leading-[21px] text-muted">{cause.detail}</p>}
          {cause.top && cause.top.length > 0 && (
            <ul key={openings} className="mt-4 max-w-[480px] space-y-3">
              {cause.top.map((item, index) => {
                const percent = Math.round(item.probability * 100);
                return (
                  <li key={item.group}>
                    <div className="flex items-baseline justify-between gap-3 text-sm leading-5">
                      <span className="text-ink">{item.label}</span>
                      <span className="tabular font-semibold text-ink">{percent}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 rounded-full bg-raised" aria-hidden>
                      <div className="draw h-full rounded-full bg-navy-700" style={{ width: `${percent}%`, ...stagger(index) }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {cause.features && <p className="mt-3 text-[13px] leading-5 text-muted">What the model saw: {cause.features}</p>}
          {data.confirmed_cause && (
            <p className="mt-3 text-sm leading-[21px] text-ink">
              Confirmed at closing: <strong>{CAUSES.find(([key]) => key === data.confirmed_cause)?.[1] ?? data.confirmed_cause}</strong>
            </p>
          )}
        </div>
      </div>
    </ReadingGroup>
  );
}

const CHECK_BOX = "grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px] border-[1.5px]";

/** One task: the check, the title, the owner and the due state. Its detail waits in a fold behind the chevron. */
function TaskRow({ task, actions, nowMs, closed }: { task: TaskItem; actions?: IncidentActions; nowMs: number; closed: boolean }) {
  const done = task.status === "done";
  const overdue = !done && !closed && new Date(task.due_at).getTime() < nowMs;
  const row = useRef<HTMLLIElement>(null);
  const wasDone = useRef(done);

  // When a task is ticked (here, by another operator, or by the replay moving on), its row pops once.
  useEffect(() => {
    if (wasDone.current === done) return;
    wasDone.current = done;
    const element = row.current;
    if (!element) return;
    element.classList.remove("pop");
    void element.offsetWidth;
    element.classList.add("pop");
  }, [done]);

  const check = actions ? (
    <button
      onClick={() => actions.onTask(task.id, !done)}
      disabled={actions.busy || closed}
      aria-pressed={done}
      aria-label={done ? `Reopen: ${task.title}` : `Mark done: ${task.title}`}
      className={`${CHECK_BOX} transition-colors ${done ? "border-ok bg-ok text-white" : "border-line-strong bg-card text-transparent hover:border-ink hover:text-line-strong"}`}
    >
      <Check size={16} strokeWidth={2.5} aria-hidden />
    </button>
  ) : (
    <span
      role="img"
      aria-label={done ? "Done" : "Not done"}
      title={done ? "Done" : "Sign in as operator to tick tasks"}
      // Read only: a dashed, faint box, so it never passes for a checkbox that can be ticked.
      className={`${CHECK_BOX} cursor-not-allowed ${done ? "border-ok bg-ok text-white" : "border-dashed border-line-strong bg-raised/60"}`}
    >
      {done && <Check size={16} strokeWidth={2.5} aria-hidden />}
    </span>
  );
  const due = done ? (
    <span className="text-muted">
      Done {formatIstTime(task.done_at)} by {task.done_by}
    </span>
  ) : (
    <span className={overdue ? "font-semibold text-critical" : closed ? "text-muted" : "text-ink"}>{dueText(task.due_at, nowMs, closed)}</span>
  );
  const title = <span className={done ? "text-muted line-through decoration-line-strong" : ""}>{task.title}</span>;
  const owner = (
    <>
      Owner: {task.owner_role}
      {/* Narrow screens drop the fold's right-hand side, so the due state joins the owner line there. */}
      <span className="block sm:hidden">{due}</span>
    </>
  );

  return (
    <li ref={row} className="flex items-start gap-3 px-5 py-1.5">
      <span className="mt-[7px] shrink-0">{check}</span>
      {task.detail ? (
        <ReadingGroup variant="inline" level={3} className="flex-1" title={title} summary={owner} aside={<span className="tabular text-sm">{due}</span>}>
          <p className="max-w-[72ch] text-sm leading-[21px] text-muted">{task.detail}</p>
        </ReadingGroup>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3 py-2">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold leading-5 [font-stretch:100%]">{title}</h3>
            <p className="mt-0.5 text-sm leading-5 text-muted">{owner}</p>
          </div>
          <span className="tabular hidden text-sm sm:inline">{due}</span>
        </div>
      )}
    </li>
  );
}

/** One drafted alert as a sheet. The hatched strip at the top says what it is: an exercise draft that goes nowhere. */
function AlertCard({ alert, actions, capXml }: { alert: AlertDraft; actions?: IncidentActions; capXml?: string }) {
  const [showCap, setShowCap] = useState(false);
  const [loadedCap, setLoadedCap] = useState<string | null>(capXml ?? null);
  const order = ["en", "hi", "or"].filter((code) => alert.texts[code]);
  const [language, setLanguage] = useState(order[0] ?? "en");
  const text = alert.texts[language];

  const toggleCap = async () => {
    if (!showCap && !loadedCap) {
      try {
        const response = await fetch(`/api/v1/alerts/${alert.id}/cap.xml`);
        setLoadedCap(response.ok ? await response.text() : "The CAP file could not be loaded.");
      } catch {
        setLoadedCap("The CAP file could not be loaded.");
      }
    }
    setShowCap((v) => !v);
  };

  const downloadFromMemory = () => {
    if (!loadedCap) return;
    const url = URL.createObjectURL(new Blob([loadedCap], { type: "application/xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `afterbell-exercise-${alert.id}.xml`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <article className="overflow-hidden rounded-[14px] border border-line bg-card">
      <header className="hatch flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 text-[13px] leading-[18px]">
        <span className="font-semibold text-ink">Exercise draft, not sent anywhere</span>
        <ModeChip tone={alert.status === "approved" ? "live" : "plain"}>
          {alert.status === "approved" ? `Approved by operator ${formatIstTime(alert.approved_at)}` : "Draft, awaiting operator approval"}
        </ModeChip>
        <span className="text-muted">Drafted {formatIst(alert.created_at)}</span>
      </header>

      <div className="px-5 pb-5 pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Alert language">
            {order.map((code) => (
              <button key={code} role="tab" aria-selected={language === code} onClick={() => setLanguage(code)} className="seg">
                {alert.texts[code].language}
              </button>
            ))}
          </div>
          {text && (
            <span className="ml-auto">
              <ModeChip tone={text.review === "needs_review" ? "warn" : "plain"}>{text.review_label}</ModeChip>
            </span>
          )}
        </div>
        {text && (
          <div lang={language} role="tabpanel" className="mt-4 max-w-[68ch]">
            <p className="text-[19px] font-semibold leading-[26px] text-ink">{text.headline}</p>
            <p className="mt-2 text-[15px] leading-6 text-ink">{text.description}</p>
            <p className="mt-2 text-[15px] leading-6 text-ink">{text.instruction}</p>
            {language === "or" && (
              <p lang="en" className="mt-3 text-[13px] leading-[18px] text-muted">
                Audio is not available for Odia: neither Gnani nor the free speech library we tried has an Odia voice. The text is shown instead.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button className="btn btn-quiet btn-sm" onClick={() => void toggleCap()} aria-expanded={showCap}>
            <FileText size={16} aria-hidden /> {showCap ? "Hide the CAP 1.2 file" : "Show the CAP 1.2 file"}
          </button>
          {capXml ? (
            <button className="btn btn-quiet btn-sm" onClick={downloadFromMemory}>
              <Download size={16} aria-hidden /> Download CAP file
            </button>
          ) : (
            <a className="btn btn-quiet btn-sm no-underline" href={`/api/v1/alerts/${alert.id}/cap.xml`}>
              <Download size={16} aria-hidden /> Download CAP file
            </a>
          )}
          {actions && alert.status !== "approved" && (
            <button className="btn btn-primary btn-sm" disabled={actions.busy} onClick={() => actions.onApproveAlert(alert.id)}>
              Approve draft
            </button>
          )}
        </div>
        <p className="mt-2.5 text-[13px] leading-[18px] text-faint">
          Format-ready for the official channel. Status is Exercise; only authorised agencies can publish there.
        </p>
        {showCap && (
          <pre className="fade-in mt-4 max-h-80 overflow-auto rounded-[10px] bg-raised p-4 text-xs leading-5 text-ink" tabIndex={0}>
            {loadedCap ?? "Loading…"}
          </pre>
        )}
      </div>
    </article>
  );
}

export function IncidentView({
  data,
  actions,
  replayNowMs,
  capByAlert,
  signedOutHint = true,
}: {
  data: IncidentDetail;
  actions?: IncidentActions;
  /** Set by the replay: the scenario clock, so elapsed times follow the scrubber. */
  replayNowMs?: number;
  capByAlert?: Record<string, string>;
  signedOutHint?: boolean;
}) {
  const liveNow = useNow(replayNowMs === undefined ? 15000 : 3600000);
  const nowMs = replayNowMs ?? liveNow;
  const [closeCause, setCloseCause] = useState(data.likely_cause.group ?? "other_unknown_fever");
  const [tab, setTab] = useState("tasks");
  const closed = data.status === "closed";
  const doneCount = data.tasks.filter((t) => t.status === "done").length;
  const readOnlyHint = !actions && signedOutHint && !closed;
  const closeForm = Boolean(actions) && !closed;
  // The replay shows this view inside its own page, so its tabs need ids of their own.
  const idBase = replayNowMs === undefined ? "incident" : "replay-incident";

  const latestAlert = data.alerts[data.alerts.length - 1];
  const alertState = !latestAlert ? "None" : latestAlert.status === "approved" ? "Approved" : "Draft";
  const side = Boolean(data.routing || data.hostel);

  const tabs = [
    { key: "tasks", label: "Tasks", meta: `${doneCount}/${data.tasks.length}` },
    ...(data.recall.applies ? [{ key: "recall", label: "Recall", meta: data.recall.total }] : []),
    { key: "alert", label: "Alert", meta: alertState },
    { key: "readiness", label: "Readiness", meta: data.readiness.band },
    { key: "reports", label: "Reports", meta: data.signals.length },
    { key: "record", label: "Record", meta: data.timeline.length },
  ];
  const active = tabs.some((t) => t.key === tab) ? tab : "tasks";

  return (
    <div>
      {/* The instrument: what, where, how bad, and the clock. The one navy thing on the page. */}
      <section className="night rise rounded-[20px]" style={stagger(0)}>
        <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-6 p-5 sm:p-6">
          <div className="min-w-0 flex-[1_1_480px]">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityTag severity={data.severity} />
              <DataBadge simulated={data.is_simulated} />
              <ModeChip>{closed ? "Closed" : "Open"}</ModeChip>
            </div>
            <h1 className="mt-3 text-[30px] font-[640] leading-[1.08] sm:text-[36px]">{incidentTitle(data.title, data.is_simulated)}</h1>
            <p className="mt-2 flex items-start gap-1.5 text-[15px] leading-[22px] text-muted">
              <MapPin size={16} className="mt-[3px] shrink-0" aria-hidden /> {placeLine(data)}
            </p>
            <dl className="mt-5 flex flex-wrap items-end gap-x-9 gap-y-5">
              <HeaderFigure label="People ill" value={data.total_ill} />
              <HeaderFigure label="Deaths" value={data.total_deaths} tone={data.total_deaths > 0 ? "text-critical" : "text-ink"} />
              <HeaderFigure label="Reports joined" value={data.signals.length} />
              <div className="flex flex-col-reverse">
                <dt className="mt-1.5 text-[13px] leading-[18px] text-muted">First signal</dt>
                <dd className="tabular text-[15px] font-semibold leading-5 text-ink">{formatIst(data.first_signal_at)}</dd>
              </div>
            </dl>
          </div>
          <div className="shrink-0 sm:text-right">
            <p className="text-[13px] leading-[18px] text-muted">{closed ? "Time from first signal to closing" : "Time since the first signal"}</p>
            <div className="mt-2">
              <LiveClock since={data.first_signal_at} until={data.closed_at} size="lg" frozenAtMs={replayNowMs} />
            </div>
          </div>
        </div>
        <div className="border-t border-line px-5 pb-5 pt-4 sm:px-6">
          <ClockTrack clock={data.clock} />
        </div>
      </section>

      <div className="rise mt-4" style={stagger(1)}>
        <WhyRow data={data} />
      </div>

      <div className="rise mt-5" style={stagger(2)}>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 border-b border-line">
          <Tabs idBase={idBase} label="Incident" tabs={tabs} active={active} onChange={setTab} className="-mb-px" />
          {readOnlyHint && <p className="pb-3 text-[13px] leading-5 text-muted">Read only. Sign in as operator to make changes.</p>}
        </div>

        <TabPanel idBase={idBase} tab="tasks" active={active} className="pt-5">
          <TabHead
            title={`Playbook: ${data.playbook.title}`}
            badges={
              data.playbook.sources.length > 0 && (
                <InfoTip label="Sources">
                  <TipLinks sources={data.playbook.sources} />
                </InfoTip>
              )
            }
          />
          <p className="max-w-[68ch] text-base leading-[25px] text-ink">{data.playbook.summary}</p>
          <p className="mt-1.5 text-sm font-semibold leading-5 text-ink">{data.playbook.clinician_note}</p>
          {data.tasks.length > 0 && (
            // An untitled sheet gives its body a top padding; the rows carry their own, so it is taken off.
            <Panel className="mt-5" bodyClassName="!pt-0 py-1">
              <ul className="divide-y divide-line">
                {data.tasks.map((task) => (
                  <TaskRow key={task.id} task={task} actions={actions} nowMs={nowMs} closed={closed} />
                ))}
              </ul>
            </Panel>
          )}
        </TabPanel>

        {data.recall.applies && (
          <TabPanel idBase={idBase} tab="recall" active={active} className="pt-5">
            <TabHead
              title="Recall list"
              badges={
                <>
                  <DataBadge simulated />
                  <InfoTip label="Who is on it">
                    Everyone who drank from the same source, including people who feel well. {data.recall.note}
                  </InfoTip>
                </>
              }
            />
            <div className="grid gap-x-12 gap-y-6 xl:grid-cols-[264px_minmax(0,1fr)]">
              <div>
                <dl className="grid max-w-[360px] grid-cols-2 gap-x-6 gap-y-5">
                  {(Object.keys(CONTACT_LABELS) as RecallPerson["contact_status"][]).map((status) => (
                    <div key={status} className="flex flex-col-reverse">
                      <dt className="mt-1.5 text-[13px] leading-[18px] text-muted">{CONTACT_LABELS[status]}</dt>
                      <dd className="figure text-[40px] text-ink">
                        <CountUp value={data.recall.by_status[status] ?? 0} />
                      </dd>
                    </div>
                  ))}
                </dl>
                {closeForm && (
                  <button className="btn btn-quiet btn-sm mt-6" disabled={actions?.busy} onClick={() => actions?.onAddRecall(5)}>
                    Add 5 synthetic people
                  </button>
                )}
              </div>
              {data.recall.total === 0 ? (
                <p className="text-[15px] text-ink">No one is on the list yet</p>
              ) : (
                // The table scrolls inside its sheet, never the page. The height stops part-way through a row, so it is
                // plain that the list goes on.
                <Panel className="overflow-hidden" bodyClassName="!pt-0">
                  <div className="max-h-[19rem] overflow-auto">
                    <table className="w-full min-w-[440px] whitespace-nowrap text-left text-sm">
                      <thead className="sticky top-0 bg-card text-[13px] text-muted">
                        <tr className="[&>th]:font-medium [&>th]:shadow-[inset_0_-1px_0_var(--color-line)]">
                          <th className="py-2.5 pl-5 pr-3">Person</th>
                          <th className="py-2.5 pr-3">Phone</th>
                          <th className="py-2.5 pr-3">Village</th>
                          <th className="py-2.5 pr-5">Contact status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recall.people.map((person) => (
                          <tr key={person.id} className="border-b border-line last:border-0">
                            <td className="py-2.5 pl-5 pr-3 text-ink">{person.label}</td>
                            <td className="tabular py-2.5 pr-3 text-muted">{person.phone}</td>
                            <td className="py-2.5 pr-3 text-ink">{person.village}</td>
                            <td className="py-2 pr-5">
                              {actions && !closed ? (
                                <select
                                  className="field !w-auto !py-1 !pl-2.5 !text-sm !leading-5"
                                  value={person.contact_status}
                                  disabled={actions.busy}
                                  aria-label={`Contact status for ${person.label}`}
                                  onChange={(e) => actions.onRecallStatus(person.id, e.target.value as RecallPerson["contact_status"])}
                                >
                                  {Object.entries(CONTACT_LABELS).map(([value, label]) => (
                                    <option key={value} value={value}>
                                      {label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className={person.contact_status === "not_contacted" ? "font-medium text-ink" : "text-muted"}>
                                  {CONTACT_LABELS[person.contact_status]}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Panel>
              )}
            </div>
          </TabPanel>
        )}

        <TabPanel idBase={idBase} tab="alert" active={active} className="pt-5">
          <TabHead
            title="Public alert"
            badges={
              <>
                <DataBadge simulated />
                {data.alerts.length === 0 && (
                  <InfoTip label="What a draft is">
                    A draft is written in English, Hindi and Odia from this incident, with a CAP 1.2 file. It is previewed here and never sent.
                  </InfoTip>
                )}
              </>
            }
          />
          <div className="max-w-[880px]">
            {data.alerts.length === 0 ? (
              <p className="text-[15px] text-muted">No alert has been drafted.</p>
            ) : (
              // The newest draft first: it is the one waiting for a decision.
              <div className="space-y-4">
                {[...data.alerts].reverse().map((alert) => (
                  <AlertCard key={alert.id} alert={alert} actions={actions} capXml={capByAlert?.[alert.id]} />
                ))}
              </div>
            )}
            {closeForm && (
              // Once a draft exists, approving it is the main action, so drafting again steps back to a quiet button.
              <button className={`btn mt-4 ${data.alerts.length === 0 ? "btn-primary" : "btn-quiet"}`} disabled={actions?.busy} onClick={actions?.onDraftAlert}>
                {data.alerts.length === 0 ? "Draft the alert" : "Draft again"}
              </button>
            )}
          </div>
        </TabPanel>

        <TabPanel idBase={idBase} tab="readiness" active={active} className="pt-5">
          <div className={`grid gap-x-12 gap-y-10 ${side ? "xl:grid-cols-2" : "max-w-[760px]"}`}>
            <section className="min-w-0">
              <TabHead title="Readiness" badges={<DataBadge simulated />} />
              <Panel>
                <ReadinessPanel panel={data.readiness} />
              </Panel>
            </section>
            {side && (
              <div className="min-w-0 space-y-10">
                {data.routing && (
                  <section>
                    <TabHead title="Routing advice" badges={<DataBadge simulated />} />
                    <p className="max-w-[68ch] text-[15px] font-semibold leading-[22px] text-ink">{data.routing.summary}</p>
                    {data.routing.facilities.length > 0 && (
                      <ol className="mt-4 space-y-3">
                        {data.routing.facilities.map((f, index) => (
                          <li key={`${f.facility}-${f.item}-${index}`} className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-2">
                            <span className="tabular text-[13px] font-semibold leading-[22px] text-faint" aria-hidden>
                              {index + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[15px] leading-[22px] text-ink">
                                <span className="font-semibold">{f.facility}</span>
                                <span className="text-muted">
                                  , {f.district}
                                  {f.distance_km !== null ? `, ${Math.round(f.distance_km)} km` : ""}
                                </span>
                              </p>
                              <p className="text-[13px] leading-[18px] text-muted">
                                {f.item_label}: {f.units}
                                {Object.entries(f.also).map(([key, value]) => `; ${key.replace(/_/g, " ")}: ${value}`)}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                )}
                {data.hostel && (
                  <section>
                    <TabHead title="Hostel" />
                    <p className="text-[15px] leading-[22px] text-ink">
                      {data.hostel.name}, {data.hostel.residents} residents.
                    </p>
                    <Link className="btn btn-quiet btn-sm mt-3 no-underline" to={`/hostels/${data.hostel.key}`}>
                      See the daily counts
                    </Link>
                  </section>
                )}
              </div>
            )}
          </div>
        </TabPanel>

        <TabPanel idBase={idBase} tab="reports" active={active} className="pt-5">
          <TabHead title="Reports behind this incident" />
          <ul className="grid gap-x-10 gap-y-8 lg:grid-cols-2 xl:grid-cols-3">
            {data.signals.map((signal) => (
              <li key={signal.id} className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px] leading-[18px] text-muted">
                  <span className="font-semibold text-ink">{signal.source_label}</span>
                  <span className="tabular">{formatIst(signal.received_at)}</span>
                  <DataBadge simulated={signal.is_simulated} />
                  <ModeChip>{signal.extraction_mode === "llm" ? "Read by LLM" : "Read by rules"}</ModeChip>
                  {signal.redactions.length > 0 && <ModeChip>Masked: {signal.redactions.map((r) => `${r.count} ${r.kind}`).join(", ")}</ModeChip>}
                </div>
                <p className="mt-2 text-[15px] leading-6 text-ink">{signal.text}</p>
                <p className="mt-1.5 text-[13px] leading-5 text-muted">
                  Read as: {signal.number_ill ?? "count not stated"} ill{signal.deaths ? `, ${signal.deaths} dead` : ""}; exposure{" "}
                  {signal.extracted.exposure.replace(/_/g, " ")}; symptoms {signal.symptom_labels.join(", ").toLowerCase() || "not stated"}
                  {signal.block || signal.district ? `; place ${[signal.block, signal.district].filter(Boolean).join(", ")}` : ""}.
                </p>
              </li>
            ))}
          </ul>
        </TabPanel>

        <TabPanel idBase={idBase} tab="record" active={active} className="pt-5">
          <div className={`grid gap-x-12 gap-y-10 ${closeForm ? "xl:grid-cols-[minmax(0,1fr)_380px]" : "max-w-[880px]"}`}>
            <section className="min-w-0">
              <TabHead
                title="Timed record"
                right={
                  replayNowMs === undefined && (
                    <a className="link" href={`/api/v1/incidents/${data.id}/record.md`}>
                      Download the record
                    </a>
                  )
                }
              />
              <Panel className="overflow-hidden" bodyClassName="!pt-0">
                <ol className="max-h-[440px] divide-y divide-line overflow-auto">
                  {data.timeline.map((event, index) => (
                    <li key={`${event.at}-${index}`} className="grid grid-cols-[44px_minmax(0,1fr)] gap-3 px-5 py-3">
                      <span className="tabular text-[13px] font-semibold leading-5 text-ink">{formatIstTime(event.at)}</span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium leading-5 text-ink">{event.stage === "note" ? event.note : event.label}</p>
                        <p className="mt-0.5 text-[13px] leading-[18px] text-muted">{event.stage === "note" ? event.actor : `${event.actor}. ${event.note}`}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </Panel>
            </section>
            {closeForm && actions && (
              <section className="min-w-0">
                <TabHead title="Close the incident" />
                <label className="block text-sm leading-[21px] text-muted" htmlFor="confirmed-cause">
                  Confirmed cause. It is queued as a labelled example for the next training run.
                </label>
                <select id="confirmed-cause" className="field mt-2.5" value={closeCause} onChange={(e) => setCloseCause(e.target.value)}>
                  {CAUSES.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <button className="btn btn-quiet mt-3" disabled={actions.busy} onClick={() => actions.onClose(closeCause)}>
                  Close incident
                </button>
              </section>
            )}
          </div>
        </TabPanel>
      </div>
    </div>
  );
}
