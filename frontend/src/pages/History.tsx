import { Fragment, useState, type ReactNode } from "react";
import { DataBadge, ModeChip, SourceLink } from "../components/Badges";
import { CountUp, InfoTip, ReadingGroup, rise } from "../components/Focus";
import { LoadState, PageHeader, Panel, Section } from "../components/Panel";
import { useApi } from "../lib/api";

type HistoryRow = {
  outbreak_id: string;
  district: string;
  disease: string;
  cause_group_label: string;
  cases: number | null;
  deaths: number | null;
  start_date: string | null;
  status: string | null;
  year: number;
  week: number;
  narrative: string;
  source_url: string;
};

type HistoryData = {
  source: { name: string; url: string };
  years: number[];
  total_rows_all_years: number;
  rows_matching: number;
  rows_shown: number;
  districts: string[];
  heatmap: { district: string; month: number; outbreaks: number; cases: number; deaths: number }[];
  max_outbreaks_in_a_cell: number;
  by_group: { group: string; label: string; outbreaks: number }[];
  rows: HistoryRow[];
  ingest: { note: string };
  reporting_speed?: Record<"odisha" | "india", { with_both_dates: number; same_day: number; within_2_days: number }>;
};

type ClassScore = { group: string; label: string; precision: number; recall: number; f1: number; support: number };
type Metrics = {
  backend: string;
  model: string;
  n_train: number;
  n_test: number;
  accuracy: number;
  macro_f1: number;
  majority_class: { label: string; accuracy: number };
  labels: { group: string; label: string }[];
  confusion: number[][];
  per_class: ClassScore[];
  split: { method?: string; train_until?: string; test_from?: string; test_until?: string; rows_with_symptoms_share?: number };
  input: string;
};
type MetricsData = {
  available: boolean;
  active_backend: string | null;
  baseline: Metrics | null;
  adaption: (Partial<Metrics> & { model?: string }) | null;
  adaption_note: string | null;
  rules_note: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const pct = (value: number | undefined) => (value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`);

/** Five steps of one navy, laid on the white sheet. A continuous ramp has a middle where neither dark nor light
 *  lettering clears 4.5:1, so the steps skip it: ink on the three light steps, paper on the two dark ones. */
const RAMP = [0.12, 0.28, 0.44, 0.64, 0.86];
const LIGHT_LETTERING_FROM = 3;
const EMPTY = "rgba(20,33,61,0.035)";
const navy = (alpha: number) => `rgba(20,33,61,${alpha})`;
/** Which step a count falls in, out of the largest count on show. */
const rampStep = (value: number, max: number) => Math.min(RAMP.length - 1, Math.max(0, Math.ceil((value / Math.max(1, max)) * RAMP.length) - 1));

/** How fast outbreaks reached the national reports: Odisha beside India, all years. */
function ReportingSpeed({ speed }: { speed: NonNullable<HistoryData["reporting_speed"]> }) {
  const share = (n: number, of: number) => Math.round((n / of) * 100);
  const rows = [
    { name: "Odisha", ...speed.odisha },
    { name: "India", ...speed.india },
  ];
  return (
    <Section
      title="Reported the day they began"
      aside={
        <>
          <DataBadge simulated={false} />
          <InfoTip label="How" align="right">
            Days from each report&apos;s start of outbreak to its date of reporting, 2024 to 2026, where both dates were read. Outbreaks already reach the system fast;
            Afterbell works on what happens after.
          </InfoTip>
        </>
      }
    >
      <dl className="grid grid-cols-2 gap-x-6">
        {rows.map((r) => (
          <div key={r.name}>
            <dt className="text-[14px] leading-5 text-muted">{r.name}</dt>
            <dd className="figure mt-2 text-[56px] text-ink">
              <CountUp value={share(r.same_day, r.with_both_dates)} format={(n) => `${Math.round(n)}%`} />
            </dd>
            <dd className="mt-2 text-[13px] leading-[18px] text-muted">
              {r.same_day.toLocaleString("en-IN")} of {r.with_both_dates.toLocaleString("en-IN")}; {share(r.within_2_days, r.with_both_dates)}% within two days
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Heatmap({ data }: { data: HistoryData }) {
  const cells = new Map(data.heatmap.map((c) => [`${c.district}|${c.month}`, c]));
  const max = Math.max(1, data.max_outbreaks_in_a_cell);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-xs">
        <caption className="sr-only">Outbreaks reported per district and calendar month</caption>
        <thead>
          <tr>
            <th className="sticky left-0 z-[1] bg-card pb-1 pr-2 text-left text-[13px] font-medium text-muted">District</th>
            {MONTHS.map((m) => (
              <th key={m} className="w-[6.4%] pb-1 text-center text-[13px] font-medium text-muted">
                {m}
              </th>
            ))}
            <th className="pb-1 pl-2 text-right text-[13px] font-medium text-muted">Total</th>
          </tr>
        </thead>
        <tbody>
          {data.districts.map((district) => {
            let total = 0;
            return (
              <tr key={district}>
                <th className="sticky left-0 z-[1] whitespace-nowrap bg-card pr-2 text-left text-[13px] font-medium text-ink">{district}</th>
                {MONTHS.map((_, index) => {
                  const cell = cells.get(`${district}|${index + 1}`);
                  const count = cell?.outbreaks ?? 0;
                  total += count;
                  const step = rampStep(count, max);
                  return (
                    <td
                      key={index}
                      className={`tabular h-7 rounded-[4px] text-center ${count === 0 ? "text-faint" : step >= LIGHT_LETTERING_FROM ? "font-semibold text-paper" : "font-semibold text-ink"}`}
                      style={{ backgroundColor: count === 0 ? EMPTY : navy(RAMP[step]) }}
                      title={cell ? `${district}, ${MONTHS[index]}: ${count} outbreak${count === 1 ? "" : "s"}, ${cell.cases} cases, ${cell.deaths} deaths` : `${district}, ${MONTHS[index]}: none reported`}
                    >
                      {/* An empty month stays a pale cell with no figure, so the eye goes to the months that had outbreaks. */}
                      {count === 0 ? <span className="sr-only">0</span> : count}
                    </td>
                  );
                })}
                <td className="tabular pl-2 text-right text-[13px] font-semibold text-ink">{total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The key under the heatmap: the five steps from fewer to more, and the count the darkest one reaches. */
function HeatKey({ max }: { max: number }) {
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] leading-5 text-muted">
      <span>Fewer</span>
      <span className="flex gap-[2px]" aria-hidden>
        {RAMP.map((alpha) => (
          <span key={alpha} className="h-3.5 w-6 rounded-[3px]" style={{ backgroundColor: navy(alpha) }} />
        ))}
      </span>
      <span>
        More, up to <span className="tabular font-semibold text-ink">{max}</span> in a month
      </span>
    </p>
  );
}

/** A measured figure: what it is, the number in the condensed cut, and one line on what it means. */
function Figure({ label, value, note, quiet = false }: { label: string; value: ReactNode; note: ReactNode; quiet?: boolean }) {
  return (
    <div>
      <dt className="text-[14px] leading-5 text-muted">{label}</dt>
      <dd className={`figure mt-2 text-[48px] ${quiet ? "text-muted" : "text-ink"}`}>{value}</dd>
      <dd className="mt-2 max-w-[42ch] text-[13px] leading-[18px] text-muted">{note}</dd>
    </div>
  );
}

/** The model's measured results. Its figures count up the first time the group is opened. */
function MetricsCard({ data, shown }: { data: MetricsData; shown: boolean }) {
  const m = data.baseline;
  if (!m) {
    return (
      <p className="text-sm text-muted">
        The cause model is not loaded on this server, so there are no measured results to show. {data.rules_note}
      </p>
    );
  }
  const at = (value: number) => (shown ? value : 0);
  return (
    <div className="space-y-7">
      <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-3">
        <Figure
          label="Accuracy on held-out reports"
          value={<CountUp value={at(m.accuracy * 100)} format={(n) => `${n.toFixed(1)}%`} />}
          note={`n = ${m.n_test} outbreaks the model never saw`}
        />
        <Figure
          label="Macro-F1"
          value={<CountUp value={at(m.macro_f1)} format={(n) => n.toFixed(3)} />}
          note="Average over cause groups, so rare groups count as much as common ones"
        />
        <Figure
          label="For comparison: always guessing the commonest group"
          value={<CountUp value={at(m.majority_class.accuracy * 100)} format={(n) => `${n.toFixed(1)}%`} />}
          note={m.majority_class.label}
          quiet
        />
      </dl>

      <dl className="grid gap-x-10 gap-y-4 text-[15px] leading-[22px] md:grid-cols-2">
        <div>
          <dt className="text-[13px] leading-5 text-muted">Model</dt>
          <dd className="mt-0.5 text-ink">{m.model}</dd>
        </div>
        <div>
          <dt className="text-[13px] leading-5 text-muted">Split</dt>
          <dd className="mt-0.5 text-ink">
            Trained on {m.n_train} outbreaks up to {m.split.train_until ?? "the cut-off"}; tested on {m.n_test} from {m.split.test_from ?? "the cut-off"} to{" "}
            {m.split.test_until ?? "the newest week"}.
          </dd>
        </div>
        <div>
          <dt className="text-[13px] leading-5 text-muted">What the model sees</dt>
          <dd className="mt-0.5 text-ink">{m.input}</dd>
        </div>
        <div>
          <dt className="text-[13px] leading-5 text-muted">What the model does not cover</dt>
          <dd className="mt-0.5 text-ink">{data.rules_note}</dd>
        </div>
      </dl>

      {/* Shown only once a second model has been scored; the submitted build has none. */}
      {data.adaption && data.adaption.accuracy !== undefined && (
        <div className="text-sm">
          <p className="font-semibold text-ink">Adaption model</p>
          <p className="text-ink">
            Accuracy {pct(data.adaption.accuracy)}, macro-F1 {data.adaption.macro_f1?.toFixed(3)} on the same {data.adaption.n_test} held-out outbreaks.
            {data.adaption.model ? ` ${data.adaption.model}.` : ""}
          </p>
        </div>
      )}

      <ReadingGroup variant="inline" level={3} title="Results for each cause group and the confusion matrix">
        <div className="grid items-start gap-x-12 gap-y-8 pt-2 xl:grid-cols-[minmax(0,1fr)_auto]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-[13px] text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Cause group</th>
                  <th className="py-2 pr-3 text-right font-medium">Test outbreaks</th>
                  <th className="py-2 pr-3 text-right font-medium">Precision</th>
                  <th className="py-2 pr-3 text-right font-medium">Recall</th>
                  <th className="py-2 text-right font-medium">F1</th>
                </tr>
              </thead>
              <tbody>
                {m.per_class.map((c) => (
                  <tr key={c.group} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3 text-ink">{c.label}</td>
                    <td className="tabular py-2 pr-3 text-right">{c.support}</td>
                    <td className="tabular py-2 pr-3 text-right">{c.precision.toFixed(2)}</td>
                    <td className="tabular py-2 pr-3 text-right">{c.recall.toFixed(2)}</td>
                    <td className="tabular py-2 text-right font-semibold text-ink">{c.f1.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="min-w-0">
            <p className="text-[13px] leading-5 text-muted">Confusion matrix. Rows are the reported cause group, columns are what the model suggested.</p>
            <div className="mt-2 overflow-x-auto">
              <table className="border-separate border-spacing-[2px] text-xs">
                <thead>
                  <tr>
                    <th />
                    {m.labels.map((l, i) => (
                      <th key={l.group} className="w-9 pb-1 text-center font-medium text-muted" title={l.label}>
                        {i + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {m.confusion.map((row, r) => {
                    const rowMax = Math.max(1, ...row);
                    return (
                      <tr key={m.labels[r].group}>
                        <th className="whitespace-nowrap pr-2 text-left font-medium text-ink">
                          {r + 1}. {m.labels[r].label}
                        </th>
                        {row.map((value, c) => {
                          // Right answers in the navy steps; confusions in amber, kept light enough for ink lettering.
                          const step = rampStep(value, rowMax);
                          const background = value === 0 ? EMPTY : r === c ? navy(RAMP[step]) : `rgba(143,82,0,${0.1 + 0.6 * (value / rowMax)})`;
                          const lettering = value === 0 ? "text-faint" : r === c && step >= LIGHT_LETTERING_FROM ? "text-paper" : "text-ink";
                          return (
                            <td key={c} className={`tabular h-7 rounded-[4px] text-center ${r === c ? "font-semibold" : ""} ${lettering}`} style={{ backgroundColor: background }}>
                              {value}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </ReadingGroup>
    </div>
  );
}

export default function History() {
  const [year, setYear] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // The model's figures count up when its group is first opened, not while it is folded.
  const [modelSeen, setModelSeen] = useState(false);
  const history = useApi<HistoryData>(year ? `/history?year=${year}` : "/history");
  const metrics = useApi<MetricsData>("/model/metrics");
  const data = history.data;
  const maxGroup = Math.max(1, ...(data?.by_group.map((g) => g.outbreaks) ?? [1]));
  const model = metrics.data?.baseline ?? null;
  const modelSummary = model
    ? `${pct(model.accuracy)} accuracy on ${model.n_test.toLocaleString("en-IN")} reports it never saw`
    : metrics.data
      ? "Not loaded on this server"
      : metrics.error
        ? "Could not load the results"
        : "Loading";
  const blocks = [rise(0), rise(1), rise(2), rise(3), rise(4)];

  return (
    <div>
      <PageHeader
        title="History"
        lead="Outbreaks in Odisha from the national weekly reports."
        aside={
          <>
            <DataBadge simulated={false} />
            <InfoTip label="About this page">
              Outbreaks in Odisha from the national weekly reports, and how the likely-cause model does on reports it has never seen.
            </InfoTip>
          </>
        }
      />
      <div className="min-w-0 space-y-4">
        <LoadState loading={history.loading && !data} error={data ? null : history.error}>
          {data && data.total_rows_all_years === 0 && (
            <p className="rounded-[14px] border border-line bg-card px-5 py-5 text-sm text-muted">
              No outbreak history is loaded on this server yet. It is read from the national weekly reports by <code>backend/scripts/ingest_ncdc.py</code>.
            </p>
          )}
          {data && data.total_rows_all_years > 0 && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Year">
                {[null, ...data.years].map((y) => (
                  <button key={y ?? "all"} onClick={() => setYear(y)} aria-pressed={year === y} className="seg">
                    {y ?? `All years (${data.years[0]} to ${data.years[data.years.length - 1]})`}
                  </button>
                ))}
                <span className="ml-2 text-sm text-muted">
                  {data.rows_matching} outbreak{data.rows_matching === 1 ? "" : "s"} reported
                </span>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className={`min-w-0 ${blocks[0].className}`} style={blocks[0].style}>
                  <Panel
                    title="Outbreaks by district and month"
                    aside={
                      <>
                        <DataBadge simulated={false} />
                        <InfoTip label="Source" align="right">
                          Each cell is the number of outbreaks that began in that calendar month. Source:{" "}
                          <a className="underline decoration-paper/40 underline-offset-[3px] hover:decoration-paper" href={data.source.url} target="_blank" rel="noopener noreferrer">
                            {data.source.name}
                          </a>
                          . {data.ingest.note}
                        </InfoTip>
                      </>
                    }
                  >
                    <Heatmap data={data} />
                    <HeatKey max={Math.max(1, data.max_outbreaks_in_a_cell)} />
                  </Panel>
                </div>
                <div className="grid min-w-0 content-start gap-10 pt-4 md:grid-cols-2 xl:grid-cols-1">
                  {data.reporting_speed && (
                    <div className={blocks[1].className} style={blocks[1].style}>
                      <ReportingSpeed speed={data.reporting_speed} />
                    </div>
                  )}
                  <div className={blocks[2].className} style={blocks[2].style}>
                    <Section
                      title="By cause group"
                      aside={
                        <>
                          <DataBadge simulated={false} />
                          <InfoTip label="How" align="right">
                            Groups are assigned from the disease named in each report. The mapping is in data/cause_groups.json.
                          </InfoTip>
                        </>
                      }
                    >
                      <ul className="space-y-3">
                        {data.by_group.map((g, index) => (
                          <li key={g.group} className="text-[14px] leading-5">
                            <div className="flex justify-between gap-3">
                              <span className="text-ink">{g.label}</span>
                              <span className="tabular font-semibold text-ink">{g.outbreaks}</span>
                            </div>
                            <div className="mt-1.5 h-1.5 rounded-full bg-raised" aria-hidden>
                              <div
                                className="draw h-full rounded-full bg-navy-700"
                                style={{ width: `${(g.outbreaks / maxGroup) * 100}%`, ["--i" as string]: index }}
                              />
                            </div>
                          </li>
                        ))}
                      </ul>
                    </Section>
                  </div>
                </div>
              </div>
            </div>
          )}
        </LoadState>

        <div className={`pt-6 ${blocks[3].className}`} style={blocks[3].style}>
          <ReadingGroup
            title="Likely-cause model"
            summary={modelSummary}
            aside={model ? <ModeChip>Baseline model, scikit-learn</ModeChip> : undefined}
            onOpenChange={(next) => next && setModelSeen(true)}
          >
            <LoadState loading={metrics.loading && !metrics.data} error={metrics.data ? null : metrics.error}>
              {metrics.data && <MetricsCard data={metrics.data} shown={modelSeen} />}
            </LoadState>
          </ReadingGroup>
        </div>

        {data && data.rows.length > 0 && (
          <div className={blocks[4].className} style={blocks[4].style}>
            <ReadingGroup title="Reported outbreaks" summary={`${data.rows_shown} of ${data.rows_matching}, newest first`} aside={<DataBadge simulated={false} />}>
              <div className="-mx-5 max-h-[560px] overflow-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="sticky top-0 z-[1] bg-card text-[13px] text-muted shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr>
                      <th className="py-2.5 pl-5 pr-3 font-medium">Began</th>
                      <th className="py-2.5 pr-3 font-medium">District</th>
                      <th className="py-2.5 pr-3 font-medium">Disease as reported</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Cases</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Deaths</th>
                      <th className="py-2.5 pr-3 font-medium">Status</th>
                      <th className="py-2.5 pr-5 font-medium">Report</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <Fragment key={row.outbreak_id}>
                        <tr className={`border-b border-line ${open === row.outbreak_id ? "bg-paper" : ""}`}>
                          <td className="tabular whitespace-nowrap py-2.5 pl-5 pr-3 align-top text-ink">
                            {row.start_date ? dateFormat.format(new Date(`${row.start_date}T00:00:00Z`)) : "Not stated"}
                          </td>
                          <td className="py-2.5 pr-3 align-top text-ink">{row.district}</td>
                          <td className="py-2.5 pr-3 align-top">
                            <button
                              className="text-left font-medium text-ink underline decoration-navy-200 underline-offset-[3px] hover:decoration-ink"
                              onClick={() => setOpen(open === row.outbreak_id ? null : row.outbreak_id)}
                              aria-expanded={open === row.outbreak_id}
                            >
                              {row.disease}
                            </button>
                            <span className="block text-[13px] text-muted">{row.cause_group_label}</span>
                          </td>
                          <td className="tabular py-2.5 pr-3 text-right align-top">{row.cases ?? "n/a"}</td>
                          <td className={`tabular py-2.5 pr-3 text-right align-top ${row.deaths ? "font-semibold text-critical" : ""}`}>{row.deaths ?? "n/a"}</td>
                          <td className="py-2.5 pr-3 align-top text-muted">{row.status ?? ""}</td>
                          <td className="whitespace-nowrap py-2.5 pr-5 align-top text-[13px]">
                            <SourceLink href={row.source_url}>
                              Week {row.week}, {row.year}
                            </SourceLink>
                          </td>
                        </tr>
                        {open === row.outbreak_id && (
                          <tr className="border-b border-line bg-paper">
                            <td colSpan={7} className="fade-in px-5 pb-4 pt-1 text-[14px] leading-[22px] text-ink">
                              <span className="block max-w-[100ch]">
                                <span className="text-[13px] text-muted">{row.outbreak_id}. As written in the report: </span>
                                {row.narrative || "No narrative in the report."}
                              </span>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </ReadingGroup>
          </div>
        )}
      </div>
    </div>
  );
}
