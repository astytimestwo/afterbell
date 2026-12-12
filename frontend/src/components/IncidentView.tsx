// The incident page body. The live incident page and the Simulia replay both render
// this component, so the replay shows exactly what an operator would see.

import { Check, Download, FileText, MapPin } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useNow } from "../lib/clock";
import { formatIst, formatIstTime, formatMinutes, relativeDue } from "../lib/time";
import type { AlertDraft, ClockStage, IncidentDetail, RecallPerson, TaskItem } from "../lib/types";
import { DataBadge, ModeChip, SeverityTag, SourceLink } from "./Badges";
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

function placeLine(d: IncidentDetail): string {
  const parts = [d.block ? `${d.block} block` : null, d.district ? `${d.district} district` : null].filter(Boolean);
  return parts.join(", ") || "Place not stated";
}

/** The clock as a track of stages: when each step happened, and how long after the first signal. */
function ClockTrack({ clock }: { clock: ClockStage[] }) {
  const nextIndex = clock.findIndex((stage) => !stage.at);
  return (
    <ol className="grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-5 xl:grid-cols-10" aria-label="Incident clock stages">
      {clock.map((stage, index) => {
        const reached = Boolean(stage.at);
        // The first stage not yet reached is the one to act on, so it alone is marked in orange.
        const next = index === nextIndex;
        return (
          <li key={stage.stage} className={`border-t-[3px] pt-2 ${reached ? "border-ink" : next ? "border-accent" : "border-line"}`}>
            <p className={`text-xs font-medium leading-tight ${reached ? "text-ink" : "text-muted"}`}>{stage.label}</p>
            {reached ? (
              <p className="tabular mt-1 text-xs text-ink">
                {formatIstTime(stage.at)}
                <span className="ml-1 text-muted">
                  {index === 0 ? "start" : `+${formatMinutes(stage.minutes_from_first_signal)}`}
                </span>
              </p>
            ) : (
              <p className={`mt-1 text-xs ${next ? "font-medium text-accent-ink" : "text-muted"}`}>{next ? "Next" : "Not yet"}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function TaskRow({ task, actions, nowMs, closed }: { task: TaskItem; actions?: IncidentActions; nowMs: number; closed: boolean }) {
  const done = task.status === "done";
  const overdue = !done && !closed && new Date(task.due_at).getTime() < nowMs;
  return (
    <li className="flex gap-3 px-4 py-3">
      {actions ? (
        <button
          onClick={() => actions.onTask(task.id, !done)}
          disabled={actions.busy || closed}
          aria-pressed={done}
          aria-label={done ? `Reopen: ${task.title}` : `Mark done: ${task.title}`}
          className={`mt-1 grid h-5 w-5 shrink-0 place-items-center rounded border ${done ? "border-ok text-ok" : "border-line-strong bg-card text-transparent hover:border-ink"}`}
        >
          <Check size={16} aria-hidden />
        </button>
      ) : (
        <span
          title={done ? "Done" : "Sign in as operator to tick tasks"}
          className={`mt-1 grid h-5 w-5 shrink-0 place-items-center rounded border ${done ? "border-ok text-ok" : "border-line text-line-strong"}`}
        >
          {done && <Check size={16} aria-hidden />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-medium leading-snug ${done ? "text-muted line-through decoration-line-strong" : "text-ink"}`}>{task.title}</p>
        {task.detail && <p className="mt-1 text-sm leading-snug text-muted">{task.detail}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>Owner: {task.owner_role}</span>
          {done ? (
            <span>
              Done {formatIstTime(task.done_at)} by {task.done_by}
            </span>
          ) : (
            <span className={`text-sm ${overdue ? "font-medium text-critical" : "text-ink"}`}>
              {overdue ? "Overdue: " : ""}
              {relativeDue(task.due_at, nowMs)} ({formatIstTime(task.due_at)})
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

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
    link.download = `sanket-exercise-${alert.id}.xml`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded border border-dashed border-muted">
      <div className="flex flex-wrap items-center gap-2 border-b border-dashed border-muted bg-paper px-3 py-2 text-xs">
        <span className="font-medium text-ink">Exercise draft, not sent anywhere</span>
        <ModeChip tone={alert.status === "approved" ? "live" : "plain"}>
          {alert.status === "approved" ? `Approved by operator ${formatIstTime(alert.approved_at)}` : "Draft, awaiting operator approval"}
        </ModeChip>
        <span className="text-muted">Drafted {formatIst(alert.created_at)}</span>
      </div>
      <div className="p-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Alert language">
          {order.map((code) => (
            <button
              key={code}
              role="tab"
              aria-selected={language === code}
              onClick={() => setLanguage(code)}
              className="seg"
            >
              {alert.texts[code].language}
            </button>
          ))}
          {text && (
            <span className="ml-auto">
              <ModeChip tone={text.review === "needs_review" ? "warn" : "plain"}>{text.review_label}</ModeChip>
            </span>
          )}
        </div>
        {text && (
          <div lang={language} role="tabpanel" className="mt-3 max-w-2xl">
            <p className="text-base font-medium leading-snug text-ink">{text.headline}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink">{text.description}</p>
            <p className="mt-2 text-sm leading-relaxed text-ink">{text.instruction}</p>
            {language === "or" && (
              <p lang="en" className="mt-2 text-xs text-muted">
                Audio is not available for Odia: neither Gnani nor the free speech library we tried has an Odia voice. The text is shown instead.
              </p>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-muted px-3 py-2">
        <button className="btn btn-quiet !py-1 !text-xs" onClick={() => void toggleCap()}>
          <FileText size={16} aria-hidden /> {showCap ? "Hide the CAP 1.2 file" : "Show the CAP 1.2 file"}
        </button>
        {capXml ? (
          <button className="btn btn-quiet !py-1 !text-xs" onClick={downloadFromMemory}>
            <Download size={16} aria-hidden /> Download CAP file
          </button>
        ) : (
          <a className="btn btn-quiet !py-1 !text-xs no-underline" href={`/api/v1/alerts/${alert.id}/cap.xml`}>
            <Download size={16} aria-hidden /> Download CAP file
          </a>
        )}
        {actions && alert.status !== "approved" && (
          <button className="btn btn-primary !py-1 !text-xs" disabled={actions.busy} onClick={() => actions.onApproveAlert(alert.id)}>
            Approve draft
          </button>
        )}
        <span className="text-xs text-muted">Format-ready for the official channel. Status is Exercise; only authorised agencies can publish there.</span>
      </div>
      {showCap && (
        <pre className="max-h-80 overflow-auto border-t border-dashed border-muted bg-raised p-3 text-xs leading-relaxed text-ink" tabIndex={0}>
          {loadedCap ?? "Loading…"}
        </pre>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm font-medium text-ink">{value}</dd>
    </div>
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
  const closed = data.status === "closed";
  const cause = data.likely_cause;
  const doneCount = data.tasks.filter((t) => t.status === "done").length;

  return (
    <div className="space-y-4">
      {/* Header: what, where, how bad, and the clock. */}
      <section className="rounded-lg border border-line bg-card">
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 p-4 sm:p-5">
          <div className="min-w-0 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <SeverityTag severity={data.severity} />
              <DataBadge simulated={data.is_simulated} />
              <ModeChip>{closed ? "Closed" : "Open"}</ModeChip>
            </div>
            <h1 className="mt-2 text-2xl font-medium leading-tight sm:text-[28px]">{data.title}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <MapPin size={16} aria-hidden /> {placeLine(data)}
            </p>
            <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
              <Fact label="People ill" value={<span className="tabular">{data.total_ill}</span>} />
              <Fact label="Deaths" value={<span className={`tabular ${data.total_deaths > 0 ? "text-critical" : ""}`}>{data.total_deaths}</span>} />
              <Fact label="Reports joined" value={<span className="tabular">{data.signals.length}</span>} />
              <Fact label="First signal" value={formatIst(data.first_signal_at)} />
            </dl>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs text-muted">{closed ? "Time from first signal to closing" : "Time since the first signal"}</p>
            <LiveClock since={data.first_signal_at} until={data.closed_at} size="lg" frozenAtMs={replayNowMs} />
          </div>
        </div>
        <div className="border-t border-line px-4 py-4 sm:px-5">
          <ClockTrack clock={data.clock} />
        </div>
      </section>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(380px,460px)]">
        <div className="min-w-0 space-y-4">
          <Panel title="Why was this flagged?" aside={<ModeChip>{data.flag.basis}</ModeChip>}>
            <p className="text-sm font-medium text-ink">{data.flag.label}</p>
            <p className="mt-1 text-sm text-muted">Rule: {data.flag.rule_text}</p>
            <ul className="mt-3 space-y-1">
              {data.flag.matched.map((line) => (
                <li key={line} className="flex gap-2 text-sm text-ink">
                  <Check size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                  {line}
                </li>
              ))}
            </ul>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 border-t border-line pt-3 sm:grid-cols-4">
              {(data.flag.totals ?? data.flag.facts).map((fact) => (
                <Fact key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </dl>
          </Panel>

          <Panel
            title="Likely cause"
            aside={<ModeChip>{cause.source === "rule" ? "Set by a rule" : cause.source === "model" ? `Cause model: ${cause.backend}` : "No suggestion"}</ModeChip>}
          >
            <p className="text-base font-medium text-ink">{cause.label}</p>
            {cause.detail && <p className="mt-1 text-sm text-muted">{cause.detail}</p>}
            {cause.top && cause.top.length > 0 && (
              <ul className="mt-3 space-y-2">
                {cause.top.map((item) => (
                  <li key={item.group} className="grid grid-cols-[minmax(0,1fr)_3.2rem] items-center gap-3 text-sm">
                    <div>
                      <div className="flex justify-between gap-3">
                        <span className="text-ink">{item.label}</span>
                      </div>
                      <div className="mt-1 h-1 rounded-full bg-raised" aria-hidden>
                        <div className="h-1 rounded-full bg-navy-500" style={{ width: `${Math.round(item.probability * 100)}%` }} />
                      </div>
                    </div>
                    <span className="tabular text-right font-medium text-ink">{Math.round(item.probability * 100)}%</span>
                  </li>
                ))}
              </ul>
            )}
            {cause.features && <p className="mt-3 text-xs text-muted">What the model saw: {cause.features}</p>}
            {data.confirmed_cause && (
              <p className="mt-3 border-t border-line pt-3 text-sm">
                Confirmed at closing: <strong>{CAUSES.find(([key]) => key === data.confirmed_cause)?.[1] ?? data.confirmed_cause}</strong>
              </p>
            )}
          </Panel>

          <Panel
            title={`Playbook: ${data.playbook.title}`}
            aside={
              <span>
                {doneCount} of {data.tasks.length} done
                {!actions && signedOutHint && !closed ? ". Read only: sign in at the top of the page to tick tasks" : ""}
              </span>
            }
            bodyClassName=""
          >
            <div className="border-b border-line px-4 py-3">
              <p className="text-sm text-ink">{data.playbook.summary}</p>
              <p className="mt-2 text-xs font-medium text-ink">{data.playbook.clinician_note}</p>
            </div>
            <ul className="divide-y divide-line">
              {data.tasks.map((task) => (
                <TaskRow key={task.id} task={task} actions={actions} nowMs={nowMs} closed={closed} />
              ))}
            </ul>
            {data.playbook.sources.length > 0 && (
              <p className="border-t border-line px-4 py-3 text-xs text-muted">
                Sources:{" "}
                {data.playbook.sources.map((source, index) => (
                  <span key={source.url}>
                    {index > 0 ? "; " : ""}
                    <SourceLink href={source.url}>{source.label}</SourceLink>
                  </span>
                ))}
              </p>
            )}
          </Panel>

          {data.recall.applies && (
            <Panel
              title="Recall list"
              aside={
                <>
                  <DataBadge simulated />
                  <span>{data.recall.total} people</span>
                </>
              }
              bodyClassName=""
            >
              <p className="px-4 pt-3 text-sm text-muted">
                Everyone who drank from the same source, including people who feel well. {data.recall.note}
              </p>
              {data.recall.total === 0 ? (
                <p className="px-4 py-3 text-sm text-ink">No one is on the list yet</p>
              ) : (
                <>
                  <p className="flex flex-wrap gap-x-5 gap-y-1 px-4 py-3 text-sm">
                    {(Object.keys(CONTACT_LABELS) as RecallPerson["contact_status"][]).map((status) => (
                      <span key={status}>
                        {CONTACT_LABELS[status]}: <strong className="tabular">{data.recall.by_status[status] ?? 0}</strong>
                      </span>
                    ))}
                  </p>
                  <div className="max-h-72 overflow-auto border-t border-line">
                    <table className="w-full min-w-[440px] whitespace-nowrap text-left text-sm">
                      <thead className="sticky top-0 bg-card text-xs text-muted">
                        <tr className="border-b border-line">
                          <th className="px-4 py-2 font-medium">Person</th>
                          <th className="py-2 pr-3 font-medium">Phone</th>
                          <th className="py-2 pr-3 font-medium">Village</th>
                          <th className="py-2 pr-4 font-medium">Contact status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.recall.people.map((person) => (
                          <tr key={person.id} className="border-b border-line last:border-0">
                            <td className="px-4 py-2 text-ink">{person.label}</td>
                            <td className="tabular py-2 pr-3 text-muted">{person.phone}</td>
                            <td className="py-2 pr-3 text-ink">{person.village}</td>
                            <td className="py-2 pr-4">
                              {actions && !closed ? (
                                <select
                                  className="rounded border border-line-strong bg-card px-1.5 py-0.5 text-sm"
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
                </>
              )}
              {actions && !closed && (
                <div className="border-t border-line px-4 py-3">
                  <button className="btn btn-quiet !py-1 !text-xs" disabled={actions.busy} onClick={() => actions.onAddRecall(5)}>
                    Add 5 synthetic people
                  </button>
                </div>
              )}
            </Panel>
          )}

          <Panel title="Public alert" aside={<DataBadge simulated />}>
            {data.alerts.length === 0 ? (
              <p className="text-sm text-muted">
                No alert has been drafted. A draft is written in English, Hindi and Odia from this incident, with a CAP 1.2 file. It is previewed here and
                never sent.
              </p>
            ) : (
              <div className="space-y-4">
                {data.alerts.map((alert) => (
                  <AlertCard key={alert.id} alert={alert} actions={actions} capXml={capByAlert?.[alert.id]} />
                ))}
              </div>
            )}
            {actions && !closed && (
              <button className="btn btn-primary mt-3" disabled={actions.busy} onClick={actions.onDraftAlert}>
                {data.alerts.length === 0 ? "Draft the alert" : "Draft again"}
              </button>
            )}
          </Panel>

          <Panel title="Reports behind this incident" aside={<span>{data.signals.length} joined</span>} bodyClassName="">
            <ul className="divide-y divide-line">
              {data.signals.map((signal) => (
                <li key={signal.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-medium text-ink">{signal.source_label}</span>
                    <span>{formatIst(signal.received_at)}</span>
                    <DataBadge simulated={signal.is_simulated} />
                    <ModeChip>{signal.extraction_mode === "llm" ? "Read by LLM" : "Read by rules"}</ModeChip>
                    {signal.redactions.length > 0 && (
                      <ModeChip>Masked: {signal.redactions.map((r) => `${r.count} ${r.kind}`).join(", ")}</ModeChip>
                    )}
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-ink">{signal.text}</p>
                  <p className="mt-2 text-xs text-muted">
                    Read as: {signal.number_ill ?? "count not stated"} ill{signal.deaths ? `, ${signal.deaths} dead` : ""}; exposure{" "}
                    {signal.extracted.exposure.replace(/_/g, " ")}; symptoms {signal.symptom_labels.join(", ").toLowerCase() || "not stated"}
                    {signal.block || signal.district ? `; place ${[signal.block, signal.district].filter(Boolean).join(", ")}` : ""}.
                  </p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel title="Readiness" aside={<DataBadge simulated />}>
            <ReadinessPanel panel={data.readiness} />
          </Panel>

          {data.routing && (
            <Panel title="Routing advice" aside={<DataBadge simulated />}>
              <p className="text-sm font-medium text-ink">{data.routing.summary}</p>
              {data.routing.facilities.length > 0 && (
                <ol className="mt-3 space-y-2">
                  {data.routing.facilities.map((f, index) => (
                    <li key={`${f.facility}-${f.item}-${index}`} className="border-l-2 border-navy-200 pl-3 text-sm">
                      <p className="font-medium text-ink">
                        {f.facility}
                        <span className="font-normal text-muted">
                          , {f.district}
                          {f.distance_km !== null ? `, ${Math.round(f.distance_km)} km` : ""}
                        </span>
                      </p>
                      <p className="text-xs text-muted">
                        {f.item_label}: {f.units}
                        {Object.entries(f.also).map(([key, value]) => `; ${key.replace(/_/g, " ")}: ${value}`)}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>
          )}

          {data.hostel && (
            <Panel title="Hostel">
              <p className="text-sm text-ink">
                {data.hostel.name}, {data.hostel.residents} residents.
              </p>
              <Link className="link mt-1 inline-block text-sm" to={`/hostels/${data.hostel.key}`}>
                See the daily counts
              </Link>
            </Panel>
          )}

          <Panel
            title="Timed record"
            aside={
              <>
                <span>{data.timeline.length} entries</span>
                {replayNowMs === undefined && (
                  <a className="link" href={`/api/v1/incidents/${data.id}/record.md`}>
                    Download the record
                  </a>
                )}
              </>
            }
            bodyClassName=""
          >
            <ol className="max-h-[440px] divide-y divide-line overflow-auto">
              {data.timeline.map((event, index) => (
                <li key={`${event.at}-${index}`} className="grid grid-cols-[3.4rem_minmax(0,1fr)] gap-3 px-4 py-3">
                  <span className="tabular text-xs font-medium text-ink">{formatIstTime(event.at)}</span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium leading-snug text-ink">{event.stage === "note" ? event.note : event.label}</p>
                    <p className="text-xs leading-snug text-muted">
                      {event.stage === "note" ? event.actor : `${event.actor}. ${event.note}`}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>

          {actions && !closed && (
            <Panel title="Close the incident">
              <label className="block text-sm text-muted" htmlFor="confirmed-cause">
                Confirmed cause. It is queued as a labelled example for the next training run.
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                <select id="confirmed-cause" className="field !w-auto flex-1" value={closeCause} onChange={(e) => setCloseCause(e.target.value)}>
                  {CAUSES.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
                <button className="btn btn-quiet" disabled={actions.busy} onClick={() => actions.onClose(closeCause)}>
                  Close incident
                </button>
              </div>
            </Panel>
          )}
          {!actions && signedOutHint && !closed && (
            <p className="text-xs text-muted">Sign in as operator (top of the page) to tick tasks, update the recall list or draft the alert</p>
          )}
        </div>
      </div>
    </div>
  );
}
