import { BellOff, FlaskConical, Tags, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { DataBadge, ModeChip, SourceLink } from "../components/Badges";
import { CountUp, InfoTip, ReadingGroup, rise } from "../components/Focus";
import { LoadState, PageHeader } from "../components/Panel";
import { useApi } from "../lib/api";
import type { Meta } from "../lib/types";

type Fact = { id: string; topic: string; text: string; sources: { label: string; url: string }[] };
type Dataset = { id: string; name: string; kind: "real" | "simulated"; detail: string; licence: string | null; url: string | null };
type Sources = { checked_on: string; facts: Fact[]; datasets: Dataset[]; limits: string[] };

const checkedFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

// What a visitor should leave with. Each one sums up sentences given in full in "What Sanket is" and on the sheets below.
const STATEMENTS: { icon: LucideIcon; text: string }[] = [
  { icon: FlaskConical, text: "Prototype, not an official system" },
  { icon: BellOff, text: "Alerts are drafted, never sent" },
  { icon: Tags, text: "Every figure says Real or Simulated" },
];

// A link inside an InfoTip, which is ink-dark: the page's link colour would vanish on it.
const TIP_LINK = "text-paper underline decoration-paper/50 underline-offset-[3px] hover:decoration-paper";

/** The staggered entrance, for blocks whose component takes no style of its own. */
function Rise({ i, className = "", children }: { i: number; className?: string; children: ReactNode }) {
  const r = rise(i);
  return (
    <div className={`${r.className} ${className}`} style={r.style}>
      {children}
    </div>
  );
}

/** One side of the provenance pair: how many, its tag, and the names. Each name opens on its detail and its source. */
function ProvenanceSheet({ simulated, items, style }: { simulated: boolean; items: Dataset[]; style: CSSProperties }) {
  const headingId = simulated ? "provenance-simulated" : "provenance-real";
  return (
    <section aria-labelledby={headingId} className={`rise rounded-[16px] border border-line bg-card p-5 ${simulated ? "hatch" : ""}`} style={style}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="flex items-baseline gap-2.5">
          <span className="figure text-[44px] text-ink">
            <CountUp value={items.length} />
          </span>
          <span className="text-[17px] leading-6">{simulated ? (items.length === 1 ? "dataset" : "datasets") : items.length === 1 ? "source" : "sources"}</span>
        </h2>
        <DataBadge simulated={simulated} />
      </div>
      <ul className="mt-3">
        {items.map((d) => (
          <li key={d.id}>
            <ReadingGroup variant="inline" level={3} title={d.name}>
              <p className="text-[15px] leading-[23px] text-muted">{d.detail}</p>
              {(d.licence || d.url) && (
                <p className="mt-1.5 text-[13px] leading-5 text-muted">{d.url ? <SourceLink href={d.url}>{d.licence ?? "Source"}</SourceLink> : d.licence}</p>
              )}
            </ReadingGroup>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A part of the system and the mode it is in. The longer sentence waits behind the "i". */
function Status({ label, value, tone = "plain", tip, align = "left" }: { label: string; value: string; tone?: "plain" | "live" | "warn"; tip: ReactNode; align?: "left" | "right" }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-0.5 text-[15px] font-semibold leading-6 text-ink">
        {label}
        <InfoTip label={<span className="sr-only">More on the {label.toLowerCase()}</span>} align={align}>
          {tip}
        </InfoTip>
      </dt>
      <dd className="mt-1">
        <ModeChip tone={tone}>{value}</ModeChip>
      </dd>
    </div>
  );
}

function Running({ modes }: { modes: Meta["modes"] }) {
  const feed = modes.official_feed;
  return (
    <dl className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
      <Status
        label="Report reader"
        value={modes.extraction.label}
        tone={modes.extraction.mode === "llm" ? "live" : "plain"}
        tip={
          modes.extraction.mode === "llm"
            ? `Calls go through the Prune gateway to ${modes.extraction.model}, and each one is listed on the Audit screen.`
            : "Keyword rules read each report. With a Prune key on the server, an LLM reads it through the gateway instead."
        }
      />
      <Status
        label="Likely-cause model"
        value={modes.cause_model.available ? modes.cause_model.label : "No model is loaded"}
        tip={
          <>
            Its measured results are on the{" "}
            <Link className={TIP_LINK} to="/history">
              History
            </Link>{" "}
            screen.
          </>
        }
      />
      <Status
        label="Official alert feed"
        value={feed.state === "live" ? "Live from SACHET" : feed.state === "cached" ? "Cached copy" : "Not fetched yet"}
        tone={feed.state === "live" ? "live" : feed.state === "cached" ? "warn" : "plain"}
        tip={
          feed.state === "live"
            ? (feed.label ?? "Live from SACHET.")
            : feed.state === "cached"
              ? "SACHET could not be reached on the last try. The last copy fetched is shown."
              : "Not fetched yet on this server."
        }
      />
      <Status label="Voice" value={modes.voice.gnani ? "On" : "Off"} tone={modes.voice.gnani ? "live" : "plain"} tip={`${modes.voice.label}. ${modes.voice.note}`} align="right" />
    </dl>
  );
}

export default function About() {
  const sources = useApi<Sources>("/sources");
  const meta = useApi<Meta>("/meta");
  const data = sources.data;
  const topics = data ? [...new Set(data.facts.map((f) => f.topic))] : [];
  const modes = meta.data?.modes;

  return (
    <div className="max-w-[1180px]">
      <PageHeader title="About Sanket" lead="What is real, what is simulated, and where each fact comes from." />

      <div className="space-y-10">
        {/* The focal row: three things to take away, before any reading. */}
        <ul className="grid gap-8 md:grid-cols-3" aria-label="In short">
          {STATEMENTS.map(({ icon: Icon, text }, i) => {
            const r = rise(i);
            return (
              <li key={text} className={`${r.className} flex items-center gap-4`} style={r.style}>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-raised text-ink">
                  <Icon size={24} aria-hidden />
                </span>
                <p className="text-[22px] font-[620] leading-[26px] text-ink [font-stretch:87.5%]">{text}</p>
              </li>
            );
          })}
        </ul>

        <LoadState loading={sources.loading && !data} error={data ? null : sources.error}>
          {data && (
            <div className="grid gap-4 md:grid-cols-2">
              <ProvenanceSheet simulated={false} items={data.datasets.filter((d) => d.kind === "real")} style={rise(3).style} />
              <ProvenanceSheet simulated items={data.datasets.filter((d) => d.kind === "simulated")} style={rise(4).style} />
            </div>
          )}
        </LoadState>

        {/* Raised above the blocks after it, so an open "i" note is not drawn under them. */}
        <Rise i={5} className="relative z-10">
          <section aria-labelledby="running-title">
            <h2 id="running-title" className="text-xl leading-7">
              What is running right now
            </h2>
            <div className="mt-3">
              <LoadState loading={meta.loading && !meta.data} error={meta.data ? null : meta.error}>
                {modes && <Running modes={modes} />}
              </LoadState>
            </div>
          </section>
        </Rise>

        {data && (
          <Rise i={6}>
            <section aria-labelledby="facts-title">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h2 id="facts-title" className="text-xl leading-7">
                  Facts and their sources
                </h2>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="chip bg-raised text-muted">Every link re-opened on {checkedFormat.format(new Date(`${data.checked_on}T00:00:00Z`))}</span>
                  <DataBadge simulated={false} />
                </span>
              </div>
              {/* One sheet holds every topic: one hairline round the list, space between the topics. */}
              <div className="mt-3 space-y-1 rounded-[16px] border border-line bg-card px-5 py-3">
                {topics.map((topic) => {
                  const facts = data.facts.filter((f) => f.topic === topic);
                  return (
                    <ReadingGroup key={topic} variant="inline" level={3} title={topic} summary={plural(facts.length, "fact")}>
                      <ul className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
                        {facts.map((fact) => (
                          <li key={fact.id}>
                            <p className="text-base leading-[26px] text-ink">{fact.text}</p>
                            <p className="mt-1 text-[13px] leading-5 text-muted">
                              {fact.sources.map((source, index) => (
                                <span key={source.url}>
                                  {index > 0 ? "; " : ""}
                                  <SourceLink href={source.url}>{source.label}</SourceLink>
                                </span>
                              ))}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </ReadingGroup>
                  );
                })}
              </div>
            </section>
          </Rise>
        )}

        <Rise i={7} className="grid items-start gap-4 lg:grid-cols-2">
          {data && (
            // The clinician note stays in sight in the summary; the full list waits in the fold.
            <ReadingGroup title="Limits of the prototype" summary={`${plural(data.limits.length, "limit")}. Clinicians decide treatment.`}>
              <ul className="list-disc space-y-2.5 pl-5 text-[15px] leading-6 text-ink marker:text-faint">
                {data.limits.map((limit) => (
                  <li key={limit}>{limit}</li>
                ))}
              </ul>
            </ReadingGroup>
          )}
          <ReadingGroup title="What Sanket is" summary="A response-coordination hub for sudden health emergencies in Odisha">
            <p className="max-w-[72ch] text-base leading-[26px] text-ink">
              Sanket (<span lang="or">ସଙ୍କେତ</span>, Odia for "signal") is a response-coordination hub for sudden health emergencies in Odisha, built for a
              hackathon. It takes in reports from many sources, opens one incident record, shows whether the district is ready to treat it, assigns tasks
              with deadlines, drafts the public alert in the official format, and keeps a timed record of every step. It is not run by, connected to or
              endorsed by any government body. Alerts are drafted and previewed and never sent.
            </p>
          </ReadingGroup>
        </Rise>

        <Rise i={8}>
          <section aria-labelledby="developers-title" className="flex flex-wrap items-center gap-x-10 gap-y-3">
            <div>
              <h2 id="developers-title" className="text-xl leading-7">
                For other apps
              </h2>
              <p className="mt-1 text-[15px] leading-6 text-muted">The hub API, and a small partner example that reports a snakebite.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <a className="btn btn-quiet btn-sm no-underline" href="/api/docs">
                API reference
              </a>
              <a className="btn btn-quiet btn-sm no-underline" href="/partner-app/">
                Partner app example
              </a>
            </div>
          </section>
        </Rise>
      </div>
    </div>
  );
}
