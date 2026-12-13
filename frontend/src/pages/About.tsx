import { ChevronDown, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { DataBadge, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Section } from "../components/Panel";
import { useApi } from "../lib/api";
import type { Meta } from "../lib/types";

type Fact = { id: string; topic: string; text: string; sources: { label: string; url: string }[] };
type Dataset = { id: string; name: string; kind: "real" | "simulated"; detail: string; licence: string | null; url: string | null };
type Sources = { checked_on: string; facts: Fact[]; datasets: Dataset[]; limits: string[] };

const checkedFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// The sections of the page, in order. The contents and the headings both come from this list.
const SECTIONS = [
  { id: "what", title: "What Sanket is" },
  { id: "provenance", title: "What is real and what is simulated" },
  { id: "facts", title: "Facts and their sources" },
  { id: "limits", title: "Limits of the prototype" },
  { id: "running", title: "What is running right now" },
  { id: "developers", title: "For other apps" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];
const IDS: readonly string[] = SECTIONS.map((s) => s.id);
const TITLE = Object.fromEntries(SECTIONS.map((s) => [s.id, s.title])) as Record<SectionId, string>;

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The section being read, for the contents: the first one reaching into a band just under the sticky bar.
 *  The last sections are too short to reach that band, so at the foot of the page the last one is marked,
 *  and a jump from the contents marks its own target. */
function useSectionInView(ready: boolean) {
  const [active, setActive] = useState(IDS[0]);
  // The jump itself scrolls the page; for a moment after it, the observers' reports are not the reader's doing.
  const pinnedUntil = useRef(0);
  const pin = useCallback((id: string) => {
    pinnedUntil.current = performance.now() + 400;
    setActive(id);
  }, []);

  useEffect(() => {
    const sections = IDS.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
    if (sections.length === 0) return;
    const last = sections[sections.length - 1];
    const inBand = new Set<string>();
    let atEnd = false;
    const update = () => {
      if (performance.now() < pinnedUntil.current) return;
      const next = atEnd && window.scrollY > 0 ? last.id : IDS.find((id) => inBand.has(id));
      if (next) setActive(next);
    };
    // From the line a jump lands on (scroll-mt-24) down to just past the middle of the window.
    const band = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) inBand.add(entry.target.id);
          else inBand.delete(entry.target.id);
        }
        update();
      },
      { rootMargin: "-96px 0px -45% 0px" },
    );
    const foot = new IntersectionObserver(
      ([entry]) => {
        atEnd = entry.intersectionRatio > 0.98;
        update();
      },
      { threshold: [0.98, 1] },
    );
    sections.forEach((section) => band.observe(section));
    foot.observe(last);
    return () => {
      band.disconnect();
      foot.disconnect();
    };
  }, [ready]);

  // A link to a section (/about#facts) is followed once the sections it may point to have loaded.
  const followed = useRef(false);
  useEffect(() => {
    if (!ready || followed.current) return;
    followed.current = true;
    const id = decodeURIComponent(window.location.hash.slice(1));
    const target = IDS.includes(id) ? document.getElementById(id) : null;
    if (target) {
      pin(id);
      target.scrollIntoView();
    }
  }, [ready, pin]);

  return { active, pin };
}

/** The contents, beside the text from 1024 px up. The section in view is inked, with a rule in the signal colour. */
function Contents({ ready }: { ready: boolean }) {
  const { active, pin } = useSectionInView(ready);
  return (
    <nav aria-label="On this page" className="hidden lg:sticky lg:top-24 lg:block lg:self-start">
      <ul className="space-y-0.5">
        {SECTIONS.map(({ id, title }) => {
          const current = id === active;
          return (
            <li key={id}>
              <a
                href={`#${id}`}
                onClick={() => pin(id)}
                aria-current={current ? "true" : undefined}
                className={`block border-l-2 py-1.5 pl-3.5 text-[15px] leading-5 no-underline transition-colors ${
                  current ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A section of the page. Text is kept to about 72 characters a line; a wide section (the provenance pair) takes the whole column. */
function Part({ id, aside, wide = false, children }: { id: SectionId; aside?: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <Section id={id} title={TITLE[id]} aside={aside} className={`scroll-mt-24 ${wide ? "" : "max-w-[72ch]"}`}>
      {children}
    </Section>
  );
}

/** One side of the provenance pair. The simulated side lies on the hatch, the same sign its tag carries. */
function DatasetColumn({ simulated, items }: { simulated: boolean; items: Dataset[] }) {
  return (
    <div className={`rounded-[14px] p-5 ${simulated ? "hatch" : "bg-card"}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <DataBadge simulated={simulated} />
        <span className="text-[13px] text-muted">{plural(items.length, simulated ? "dataset" : "source")}</span>
      </div>
      <ul className="mt-5 space-y-5">
        {items.map((d) => (
          <li key={d.id}>
            <p className="text-base font-semibold leading-6 text-ink">{d.name}</p>
            <p className="mt-1 text-[15px] leading-[23px] text-muted">{d.detail}</p>
            {(d.licence || d.url) && (
              <p className="mt-1.5 text-[13px] leading-5 text-muted">{d.url ? <SourceLink href={d.url}>{d.licence ?? "Source"}</SourceLink> : d.licence}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function FactTopic({ topic, facts, open }: { topic: string; facts: Fact[]; open: boolean }) {
  return (
    <details open={open} className="group">
      <summary className="-mx-3 flex cursor-pointer list-none items-baseline gap-3 rounded-[10px] px-3 py-2.5 transition-colors hover:bg-raised [&::-webkit-details-marker]:hidden">
        <span className="text-[17px] font-semibold leading-6 text-ink">{topic}</span>
        <span className="text-[15px] text-muted">{plural(facts.length, "fact")}</span>
        <ChevronDown size={18} aria-hidden className="ml-auto shrink-0 self-center text-muted transition-transform group-open:rotate-180" />
      </summary>
      <ul className="space-y-[18px] pb-7 pt-2">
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
    </details>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-6">
      <dt className="text-[15px] font-semibold leading-6 text-ink">{term}</dt>
      <dd className="text-[15px] leading-6 text-muted">{children}</dd>
    </div>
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
      <PageHeader title="About Sanket" lead="What is real, what is simulated, where each fact comes from, and what this prototype cannot do" />

      <div className="lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-12">
        <Contents ready={Boolean(data)} />

        <div className="min-w-0 space-y-14">
          <Part id="what">
            <p className="text-[17px] leading-7 text-ink">
              Sanket (<span lang="or">ସଙ୍କେତ</span>, Odia for "signal") is a response-coordination hub for sudden health emergencies in Odisha, built for a
              hackathon. It takes in reports from many sources, opens one incident record, shows whether the district is ready to treat it, assigns tasks
              with deadlines, drafts the public alert in the official format, and keeps a timed record of every step.
            </p>
            <p className="mt-4 flex gap-3 text-base font-semibold leading-6 text-ink">
              <ShieldAlert size={20} aria-hidden className="mt-0.5 shrink-0" />
              <span>It is not run by, connected to or endorsed by any government body. Alerts are drafted and previewed and never sent.</span>
            </p>
          </Part>

          <LoadState loading={sources.loading && !data} error={data ? null : sources.error}>
            {data && (
              <div className="space-y-14">
                <Part id="provenance" wide>
                  <div className="grid gap-6 md:grid-cols-2">
                    <DatasetColumn simulated={false} items={data.datasets.filter((d) => d.kind === "real")} />
                    <DatasetColumn simulated items={data.datasets.filter((d) => d.kind === "simulated")} />
                  </div>
                </Part>

                <Part id="facts" aside={<span>Every link re-opened on {checkedFormat.format(new Date(`${data.checked_on}T00:00:00Z`))}</span>}>
                  {topics.map((topic, index) => (
                    <FactTopic key={topic} topic={topic} facts={data.facts.filter((f) => f.topic === topic)} open={index === 0} />
                  ))}
                </Part>

                <Part id="limits">
                  <ul className="list-disc space-y-2.5 pl-5 text-[15px] leading-6 text-ink marker:text-faint">
                    {data.limits.map((limit) => (
                      <li key={limit}>{limit}</li>
                    ))}
                  </ul>
                </Part>
              </div>
            )}
          </LoadState>

          <Part id="running">
            <LoadState loading={meta.loading && !meta.data} error={meta.data ? null : meta.error}>
              {modes && (
                <dl className="space-y-4">
                  <Row term="Report reader">
                    {modes.extraction.label}
                    {modes.extraction.mode === "llm"
                      ? `. Calls go through the Prune gateway to ${modes.extraction.model}, and each one is listed on the Audit screen.`
                      : ". Keyword rules read each report. With a Prune key on the server, an LLM reads it through the gateway instead."}
                  </Row>
                  <Row term="Likely-cause model">
                    {modes.cause_model.available ? `${modes.cause_model.label}. ` : "No model is loaded. "}
                    Its measured results are on the{" "}
                    <Link className="link" to="/history">
                      History
                    </Link>{" "}
                    screen.
                  </Row>
                  <Row term="Official alert feed">
                    {modes.official_feed.state === "live"
                      ? "Live from SACHET."
                      : modes.official_feed.state === "cached"
                        ? "SACHET could not be reached on the last try. The last copy fetched is shown."
                        : "Not fetched yet on this server."}
                  </Row>
                  <Row term="Voice">
                    {modes.voice.label}. {modes.voice.note}
                  </Row>
                </dl>
              )}
            </LoadState>
          </Part>

          <Part id="developers">
            <p className="text-[15px] leading-6 text-ink">
              The hub API is described at{" "}
              <a className="link" href="/api/docs">
                /api/docs
              </a>
              , and a small partner example that reports a snakebite is at{" "}
              <a className="link" href="/partner-app/">
                /partner-app
              </a>
              .
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <a className="btn btn-quiet btn-sm no-underline" href="/api/docs">
                API reference
              </a>
              <a className="btn btn-quiet btn-sm no-underline" href="/partner-app/">
                Partner app example
              </a>
            </div>
          </Part>
        </div>
      </div>
    </div>
  );
}
