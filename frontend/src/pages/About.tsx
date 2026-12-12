import { Link } from "react-router-dom";
import { DataBadge, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Panel } from "../components/Panel";
import { useApi } from "../lib/api";
import type { Meta } from "../lib/types";

type Fact = { id: string; topic: string; text: string; sources: { label: string; url: string }[] };
type Dataset = { id: string; name: string; kind: "real" | "simulated"; detail: string; licence: string | null; url: string | null };
type Sources = { checked_on: string; facts: Fact[]; datasets: Dataset[]; limits: string[] };

const checkedFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function DatasetList({ items }: { items: Dataset[] }) {
  return (
    <ul className="divide-y divide-line">
      {items.map((d) => (
        <li key={d.id} className="px-4 py-3">
          <p className="text-sm font-semibold text-navy">{d.name}</p>
          <p className="mt-0.5 text-[13px] leading-relaxed text-ink">{d.detail}</p>
          {(d.licence || d.url) && (
            <p className="mt-1 text-xs text-muted">
              {d.url ? <SourceLink href={d.url}>{d.licence ?? "Source"}</SourceLink> : d.licence}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function About() {
  const sources = useApi<Sources>("/sources");
  const meta = useApi<Meta>("/meta");
  const data = sources.data;
  const topics = data ? [...new Set(data.facts.map((f) => f.topic))] : [];
  const modes = meta.data?.modes;

  return (
    <div>
      <PageHeader
        title="About the data"
        lead="What on these screens is real, what is simulated, where every fact comes from, and what this prototype cannot do."
      />
      <LoadState loading={sources.loading && !data} error={data ? null : sources.error}>
        {data && (
          <div className="space-y-5">
            <section className="rounded-md border border-navy bg-card px-4 py-4 sm:px-5">
              <h2 className="text-lg font-semibold">Sanket is a prototype, not an official system</h2>
              <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-ink">
                Sanket (ସଙ୍କେତ, Odia for "signal") is a response-coordination hub for sudden health emergencies in Odisha, built for a hackathon. It takes in
                reports from many sources, opens one incident record, shows whether the district is ready to treat it, assigns tasks with deadlines, drafts
                the public alert in the official format, and keeps a timed record of every step. It is not run by, connected to or endorsed by any
                government body. Alerts are drafted and previewed and never sent.
              </p>
            </section>

            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="Real" aside={<DataBadge simulated={false} />} bodyClassName="">
                <DatasetList items={data.datasets.filter((d) => d.kind === "real")} />
              </Panel>
              <Panel title="Simulated" aside={<DataBadge simulated />} bodyClassName="">
                <DatasetList items={data.datasets.filter((d) => d.kind === "simulated")} />
              </Panel>
            </div>

            <Panel
              title="Facts and their sources"
              aside={<span>Every link re-opened on {checkedFormat.format(new Date(`${data.checked_on}T00:00:00Z`))}</span>}
              bodyClassName=""
            >
              {topics.map((topic) => (
                <div key={topic} className="border-b border-line last:border-0">
                  <h3 className="px-4 pt-3.5 text-sm font-semibold">{topic}</h3>
                  <ul className="px-4 pb-3">
                    {data.facts
                      .filter((f) => f.topic === topic)
                      .map((fact) => (
                        <li key={fact.id} className="mt-2.5 max-w-4xl border-l-2 border-navy-200 pl-3">
                          <p className="text-sm leading-relaxed text-ink">{fact.text}</p>
                          <p className="mt-0.5 text-xs text-muted">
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
                </div>
              ))}
            </Panel>

            <div className="grid gap-5 lg:grid-cols-2">
              <Panel title="Limits of the prototype">
                <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink marker:text-navy-200">
                  {data.limits.map((limit) => (
                    <li key={limit}>{limit}</li>
                  ))}
                </ul>
              </Panel>

              <Panel title="What is running right now">
                {modes ? (
                  <dl className="space-y-3 text-sm">
                    <div>
                      <dt className="font-semibold text-navy">Report reader</dt>
                      <dd className="text-ink">
                        {modes.extraction.label}
                        {modes.extraction.mode === "llm"
                          ? `. Calls go through the Prune gateway to ${modes.extraction.model}, and each one is listed on the Audit screen.`
                          : ". Keyword rules read each report. With a Prune key on the server, an LLM reads it through the gateway instead."}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-navy">Likely-cause model</dt>
                      <dd className="text-ink">
                        {modes.cause_model.available ? `${modes.cause_model.label}. ` : "No model is loaded. "}
                        Its measured results are on the <Link className="link" to="/history">History</Link> screen.
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-navy">Official alert feed</dt>
                      <dd className="text-ink">
                        {modes.official_feed.state === "live"
                          ? "Live from SACHET."
                          : modes.official_feed.state === "cached"
                            ? "SACHET could not be reached on the last try. The last copy fetched is shown."
                            : "Not fetched yet on this server."}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-navy">Voice</dt>
                      <dd className="text-ink">
                        {modes.voice.label}. {modes.voice.note}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-navy">For other apps</dt>
                      <dd className="text-ink">
                        The hub API is described at{" "}
                        <a className="link" href="/api/docs">
                          /api/docs
                        </a>
                        , and a small partner example that reports a snakebite is at{" "}
                        <a className="link" href="/partner-app/">
                          /partner-app
                        </a>
                        .
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm text-muted">Loading…</p>
                )}
              </Panel>
            </div>
          </div>
        )}
      </LoadState>
    </div>
  );
}
