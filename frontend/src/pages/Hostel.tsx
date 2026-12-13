import { ArrowLeft, ArrowRight } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { DataBadge, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Panel, Section } from "../components/Panel";
import { useApi } from "../lib/api";

/** GET /hostels/{key}. The report form's side sheet reads the same payload. */
export type HostelData = {
  key: string;
  name: string;
  district: string;
  block: string | null;
  residents: number;
  is_simulated: boolean;
  reports: { date: string; present: number; sick: number; symptoms: string[]; flagged: boolean; flag_reason: string }[];
  latest: { date: string; sick: number; flagged: boolean; flag_reason: string } | null;
  rule: { rule_text: string };
  incident_id: string | null;
  incident_status: string | null;
  real_history: { text: string; outbreak_id: string; source_label: string; source_url: string } | null;
  district_hostels: { district: string; hostels: number; boarders: number; label: string; url: string; note: string } | null;
};

const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Where the hostel is and how big it is, in one line. */
export function hostelLine(data: HostelData): string {
  return `${data.block ? `${data.block} block, ` : ""}${data.district} district, ${data.residents} residents`;
}

/** Children sick each day, one column a day: the count on top, the date under it, and the word Flagged under a
 *  flagged day, so a flag never rests on colour alone. Full size on the hostel page; compact in the report form's sheet. */
export function DailyBars({ reports, compact = false, className = "" }: { reports: HostelData["reports"]; compact?: boolean; className?: string }) {
  const tallest = compact ? 72 : 240;
  const max = Math.max(4, ...reports.map((r) => r.sick));
  return (
    <div className={`overflow-x-auto ${className}`}>
      <div
        role="img"
        aria-label={`Daily sick counts: ${reports.map((r) => `${r.date} ${r.sick}${r.flagged ? " (flagged)" : ""}`).join(", ")}`}
        className={`grid grid-flow-col grid-rows-[auto_auto] ${compact ? "auto-cols-[minmax(40px,1fr)]" : "auto-cols-[minmax(52px,1fr)]"}`}
      >
        {reports.flatMap((r) => [
          <div key={`${r.date}-bar`} className="flex flex-col items-center justify-end border-b border-line-strong" style={{ height: tallest + (compact ? 24 : 32) }}>
            <span className={`figure text-ink ${compact ? "text-[16px]" : "text-[20px]"}`}>{r.sick}</span>
            <span
              className={`mt-1.5 block w-full rounded-t-[4px] ${compact ? "max-w-[16px]" : "max-w-[28px]"} ${r.flagged ? "bg-high" : "bg-navy-700"}`}
              style={{ height: r.sick > 0 ? Math.max(3, (r.sick / max) * tallest) : 0 }}
            />
          </div>,
          <div key={`${r.date}-day`} className={`flex flex-col items-center pt-1.5 text-center [font-stretch:87.5%] ${compact ? "text-[12px] leading-4" : "text-[13px] leading-[18px]"}`}>
            <span className="whitespace-nowrap text-muted">{dayFormat.format(new Date(`${r.date}T00:00:00Z`))}</span>
            {r.flagged && <span className="font-semibold text-high">Flagged</span>}
          </div>,
        ])}
      </div>
    </div>
  );
}

export default function HostelPage() {
  const { key } = useParams();
  const { data, loading, error } = useApi<HostelData>(key ? `/hostels/${key}` : null, 30000);

  return (
    <div>
      <Link to="/report?form=hostel" className="btn btn-ghost btn-sm -ml-3 mb-1 no-underline">
        <ArrowLeft size={16} aria-hidden /> Report intake
      </Link>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && (
          <>
            <PageHeader title={data.name} lead={hostelLine(data)} aside={<DataBadge simulated={data.is_simulated} />} />
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
              <Panel title="Children sick each day" aside={<span>{data.reports.length} day{data.reports.length === 1 ? "" : "s"} on record</span>}>
                {data.reports.length === 0 ? (
                  <p className="text-sm text-muted">No daily counts have been filed</p>
                ) : (
                  <DailyBars reports={data.reports} className="mt-2" />
                )}
                <p className="mt-6 max-w-[80ch] text-sm text-muted">Rule: {data.rule.rule_text}</p>
                {data.latest?.flagged && <p className="mt-1.5 max-w-[80ch] text-sm font-semibold text-high">Latest day: {data.latest.flag_reason}.</p>}
              </Panel>

              <div className="space-y-9">
                <Section title="Incident">
                  {data.incident_id ? (
                    <>
                      <p className="text-[15px] text-ink">This hostel has {data.incident_status === "open" ? "an open" : `a ${data.incident_status}`} incident.</p>
                      <Link className="btn btn-primary btn-sm mt-3 no-underline" to={`/incidents/${data.incident_id}`}>
                        Open the incident <ArrowRight size={16} aria-hidden />
                      </Link>
                    </>
                  ) : (
                    <p className="text-[15px] text-muted">No incident has been opened for this hostel</p>
                  )}
                </Section>
                {data.district_hostels && (
                  <Section title={`Hostels in ${data.district_hostels.district}`} aside={<DataBadge simulated={false} />}>
                    <p className="figure text-[40px] text-ink">{data.district_hostels.hostels}</p>
                    <p className="mt-2 text-[15px] leading-[22px] text-ink">
                      ST and SC hostels with {data.district_hostels.boarders.toLocaleString("en-IN")} boarders. The one above is invented; these are real.
                    </p>
                    <p className="mt-2 text-[13px] leading-5 text-muted">
                      <SourceLink href={data.district_hostels.url}>{data.district_hostels.label}</SourceLink>
                    </p>
                  </Section>
                )}
                {data.real_history && (
                  <Section title="The same district, earlier this year" aside={<DataBadge simulated={false} />}>
                    <p className="text-[15px] leading-[22px] text-ink">{data.real_history.text}</p>
                    <p className="mt-2 text-[13px] leading-5 text-muted">
                      Outbreak id {data.real_history.outbreak_id}. <SourceLink href={data.real_history.source_url}>{data.real_history.source_label}</SourceLink>
                    </p>
                  </Section>
                )}
              </div>
            </div>
          </>
        )}
      </LoadState>
    </div>
  );
}
