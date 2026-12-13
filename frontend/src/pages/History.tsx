import { Fragment, useState } from "react";
import { DataBadge, ModeChip, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Panel } from "../components/Panel";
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

/** How fast outbreaks reached the national reports: Odisha beside India, all years. */
function ReportingSpeed({ speed }: { speed: NonNullable<HistoryData["reporting_speed"]> }) {
  const pct = (n: number, of: number) => Math.round((n / of) * 100);
  const rows = [
    { name: "Odisha", ...speed.odisha },
    { name: "India", ...speed.india },
  ];
  return (
    <Panel title="Reported the day they began" aside={<DataBadge simulated={false} />}>
      <dl className="grid grid-cols-2 gap-4">
        {rows.map((r) => (
          <div key={r.name}>
            <dt className="text-xs text-muted">{r.name}</dt>
            <dd className="tabular font-display text-[28px] font-medium leading-8 text-ink">{pct(r.same_day, r.with_both_dates)}%</dd>
            <dd className="mt-1 text-xs text-muted">
              {r.same_day.toLocaleString("en-IN")} of {r.with_both_dates.toLocaleString("en-IN")}; {pct(r.within_2_days, r.with_both_dates)}% within two days
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted">
        Days from each report&apos;s start of outbreak to its date of reporting, 2024 to 2026, where both dates were read. Outbreaks already reach the system fast; Sanket works on what happens after.
      </p>
    </Panel>
  );
}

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

function Heatmap({ data }: { data: HistoryData }) {
  const cells = new Map(data.heatmap.map((c) => [`${c.district}|${c.month}`, c]));
  const max = Math.max(1, data.max_outbreaks_in_a_cell);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-xs">
        <caption className="sr-only">Outbreaks reported per district and calendar month</caption>
        <thead>
          <tr>
            <th className="sticky left-0 bg-card pr-2 text-left font-medium text-muted">District</th>
            {MONTHS.map((m) => (
              <th key={m} className="w-[6.4%] pb-1 text-center font-medium text-muted">
                {m}
              </th>
            ))}
            <th className="pl-2 text-right font-medium text-muted">Total</th>
          </tr>
        </thead>
        <tbody>
          {data.districts.map((district) => {
            let total = 0;
            return (
              <tr key={district}>
                <th className="sticky left-0 whitespace-nowrap bg-card pr-2 text-left font-medium text-ink">{district}</th>
                {MONTHS.map((_, index) => {
                  const cell = cells.get(`${district}|${index + 1}`);
                  const count = cell?.outbreaks ?? 0;
                  total += count;
                  const strength = count === 0 ? 0 : 0.14 + 0.72 * (count / max);
                  return (
                    <td
                      key={index}
                      className={`tabular h-7 rounded-xs text-center ${count === 0 ? "text-faint" : strength > 0.5 ? "font-medium text-paper" : "font-medium text-ink"}`}
                      style={{ backgroundColor: count === 0 ? "rgba(226,232,246,0.04)" : `rgba(243,241,234,${strength})` }}
                      title={cell ? `${district}, ${MONTHS[index]}: ${count} outbreak${count === 1 ? "" : "s"}, ${cell.cases} cases, ${cell.deaths} deaths` : `${district}, ${MONTHS[index]}: none reported`}
                    >
                      {count === 0 ? "0" : count}
                    </td>
                  );
                })}
                <td className="tabular pl-2 text-right font-medium text-ink">{total}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function MetricsCard({ data }: { data: MetricsData }) {
  const m = data.baseline;
  if (!m) {
    return (
      <p className="text-sm text-muted">
        The cause model is not loaded on this server, so there are no measured results to show. {data.rules_note}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-x-8 gap-y-3 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted">Accuracy on held-out reports</p>
          <p className="tabular my-1 font-display text-[28px] font-medium leading-8 text-ink">{pct(m.accuracy)}</p>
          <p className="text-xs text-muted">n = {m.n_test} outbreaks the model never saw</p>
        </div>
        <div>
          <p className="text-xs text-muted">Macro-F1</p>
          <p className="tabular my-1 font-display text-[28px] font-medium leading-8 text-ink">{m.macro_f1.toFixed(3)}</p>
          <p className="text-xs text-muted">Average over cause groups, so rare groups count as much as common ones</p>
        </div>
        <div>
          <p className="text-xs text-muted">For comparison: always guessing the commonest group</p>
          <p className="tabular my-1 font-display text-[28px] font-medium leading-8 text-muted">{pct(m.majority_class.accuracy)}</p>
          <p className="text-xs text-muted">{m.majority_class.label}</p>
        </div>
      </div>
      <dl className="grid gap-x-8 gap-y-2 border-t border-line pt-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">Model</dt>
          <dd className="text-ink">{m.model}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Split</dt>
          <dd className="text-ink">
            Trained on {m.n_train} outbreaks up to {m.split.train_until ?? "the cut-off"}; tested on {m.n_test} from {m.split.test_from ?? "the cut-off"} to{" "}
            {m.split.test_until ?? "the newest week"}.
          </dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-xs text-muted">What the model sees</dt>
          <dd className="text-ink">{m.input}</dd>
        </div>
      </dl>

      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer text-sm font-medium text-ink">Results for each cause group and the confusion matrix</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="text-xs text-muted">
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
                  <td className="tabular py-2 text-right font-medium text-ink">{c.f1.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-muted">Confusion matrix. Rows are the reported cause group, columns are what the model suggested.</p>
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
                    {row.map((value, c) => (
                      <td
                        key={c}
                        className={`tabular h-7 rounded-xs text-center ${r === c ? "font-medium" : ""} ${value / rowMax > 0.55 ? "text-paper" : value === 0 ? "text-faint" : "text-ink"}`}
                        style={{ backgroundColor: value === 0 ? "rgba(226,232,246,0.04)" : r === c ? `rgba(243,241,234,${0.14 + 0.72 * (value / rowMax)})` : `rgba(255,178,89,${0.14 + 0.72 * (value / rowMax)})` }}
                      >
                        {value}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>

      <div className={`grid gap-3 border-t border-line pt-3 text-sm ${data.adaption?.accuracy !== undefined ? "sm:grid-cols-2" : ""}`}>
        {/* Shown only once a second model has been scored; the submitted build has none. */}
        {data.adaption && data.adaption.accuracy !== undefined && (
          <div>
            <p className="font-medium text-ink">Adaption model</p>
            <p className="text-ink">
              Accuracy {pct(data.adaption.accuracy)}, macro-F1 {data.adaption.macro_f1?.toFixed(3)} on the same {data.adaption.n_test} held-out outbreaks.
              {data.adaption.model ? ` ${data.adaption.model}.` : ""}
            </p>
          </div>
        )}
        <div>
          <p className="font-medium text-ink">What the model does not cover</p>
          <p className="text-muted">{data.rules_note}</p>
        </div>
      </div>
    </div>
  );
}

export default function History() {
  const [year, setYear] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const history = useApi<HistoryData>(year ? `/history?year=${year}` : "/history");
  const metrics = useApi<MetricsData>("/model/metrics");
  const data = history.data;
  const maxGroup = Math.max(1, ...(data?.by_group.map((g) => g.outbreaks) ?? [1]));

  return (
    <div>
      <PageHeader
        title="History"
        lead="Outbreaks in Odisha from the national weekly reports, and how the likely-cause model does on reports it has never seen"
        aside={<DataBadge simulated={false} />}
      />
      <div className="min-w-0 space-y-4">
        <LoadState loading={history.loading && !data} error={data ? null : history.error}>
          {data && data.total_rows_all_years === 0 && (
            <p className="rounded-lg border border-line bg-card px-4 py-5 text-sm text-muted">
              No outbreak history is loaded on this server yet. It is read from the national weekly reports by <code>backend/scripts/ingest_ncdc.py</code>.
            </p>
          )}
          {data && data.total_rows_all_years > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Year">
                {[null, ...data.years].map((y) => (
                  <button
                    key={y ?? "all"}
                    onClick={() => setYear(y)}
                    aria-pressed={year === y}
                    className="seg"
                  >
                    {y ?? `All years (${data.years[0]} to ${data.years[data.years.length - 1]})`}
                  </button>
                ))}
                <span className="ml-2 text-sm text-muted">
                  {data.rows_matching} outbreak{data.rows_matching === 1 ? "" : "s"} reported
                </span>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <Panel title="Outbreaks by district and month" aside={<DataBadge simulated={false} />}>
                  <Heatmap data={data} />
                  <p className="mt-3 text-xs text-muted">
                    Each cell is the number of outbreaks that began in that calendar month. Source: <SourceLink href={data.source.url}>{data.source.name}</SourceLink>.{" "}
                    {data.ingest.note}
                  </p>
                </Panel>
                <div className="min-w-0 space-y-4">
                  {data.reporting_speed && <ReportingSpeed speed={data.reporting_speed} />}
                  <Panel title="By cause group" aside={<DataBadge simulated={false} />}>
                  <ul className="space-y-3">
                    {data.by_group.map((g) => (
                      <li key={g.group} className="text-sm">
                        <div className="flex justify-between gap-3">
                          <span className="text-ink">{g.label}</span>
                          <span className="tabular font-medium text-ink">{g.outbreaks}</span>
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-raised" aria-hidden>
                          <div className="h-1 rounded-full bg-navy-500" style={{ width: `${(g.outbreaks / maxGroup) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-muted">Groups are assigned from the disease named in each report. The mapping is in data/cause_groups.json.</p>
                  </Panel>
                </div>
              </div>
            </>
          )}
        </LoadState>

        <Panel
          title="Likely-cause model: measured results"
          aside={metrics.data?.baseline ? <ModeChip>Baseline model, scikit-learn</ModeChip> : null}
        >
          <LoadState loading={metrics.loading && !metrics.data} error={metrics.data ? null : metrics.error}>
            {metrics.data && <MetricsCard data={metrics.data} />}
          </LoadState>
        </Panel>

        {data && data.rows.length > 0 && (
          <Panel
            title="Reported outbreaks"
            aside={
              <span>
                {data.rows_shown} of {data.rows_matching} shown, newest first
              </span>
            }
            bodyClassName=""
          >
            <div className="max-h-[560px] overflow-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="sticky top-0 bg-card text-xs text-muted">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2 font-medium">Began</th>
                    <th className="py-2 pr-3 font-medium">District</th>
                    <th className="py-2 pr-3 font-medium">Disease as reported</th>
                    <th className="py-2 pr-3 text-right font-medium">Cases</th>
                    <th className="py-2 pr-3 text-right font-medium">Deaths</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-4 font-medium">Report</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <Fragment key={row.outbreak_id}>
                      <tr className="border-b border-line">
                        <td className="tabular whitespace-nowrap px-4 py-2 text-ink">{row.start_date ? dateFormat.format(new Date(`${row.start_date}T00:00:00Z`)) : "Not stated"}</td>
                        <td className="py-2 pr-3 text-ink">{row.district}</td>
                        <td className="py-2 pr-3">
                          <button
                            className="text-left font-medium text-ink underline decoration-navy-200 underline-offset-2 hover:decoration-accent"
                            onClick={() => setOpen(open === row.outbreak_id ? null : row.outbreak_id)}
                            aria-expanded={open === row.outbreak_id}
                          >
                            {row.disease}
                          </button>
                          <span className="block text-xs text-muted">{row.cause_group_label}</span>
                        </td>
                        <td className="tabular py-2 pr-3 text-right">{row.cases ?? "n/a"}</td>
                        <td className={`tabular py-2 pr-3 text-right ${row.deaths ? "font-medium text-critical" : ""}`}>{row.deaths ?? "n/a"}</td>
                        <td className="py-2 pr-3 text-muted">{row.status ?? ""}</td>
                        <td className="whitespace-nowrap py-2 pr-4 text-xs">
                          <SourceLink href={row.source_url}>
                            Week {row.week}, {row.year}
                          </SourceLink>
                        </td>
                      </tr>
                      {open === row.outbreak_id && (
                        <tr className="border-b border-line bg-paper">
                          <td colSpan={7} className="px-4 py-3 text-sm leading-relaxed text-ink">
                            <span className="text-xs text-muted">{row.outbreak_id}. As written in the report: </span>
                            {row.narrative || "No narrative in the report."}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}
