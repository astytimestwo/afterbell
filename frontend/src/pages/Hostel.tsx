import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { DataBadge, SourceLink } from "../components/Badges";
import { CountUp, InfoTip, ReadingGroup, rise } from "../components/Focus";
import { LoadState, PageHeader, Panel } from "../components/Panel";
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

/** Where the hostel is, in one line. */
export function hostelPlace(data: HostelData): string {
  return `${data.block ? `${data.block} block, ` : ""}${data.district} district`;
}

/** The kit's `draw` class draws a bar sideways; these are columns, so they draw upward with the same curve and stagger.
 *  The first frame paints them at zero, the next sets their height. Later changes (a new count) glide without delay.
 *  Reduced motion turns every transition off, so the columns simply appear. */
function useDrawn(): { drawn: boolean; settled: boolean } {
  const [drawn, setDrawn] = useState(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setDrawn(true));
    });
    const timer = window.setTimeout(() => setSettled(true), 2000);
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      window.clearTimeout(timer);
    };
  }, []);
  return { drawn, settled };
}

/** Children sick each day, one column a day: the count on top, the date under it, and the word Flagged under a
 *  flagged day, so a flag never rests on colour alone. Full size on the hostel page; compact in the report form's sheet. */
export function DailyBars({ reports, compact = false, className = "" }: { reports: HostelData["reports"]; compact?: boolean; className?: string }) {
  const tallest = compact ? 100 : 240;
  const max = Math.max(4, ...reports.map((r) => r.sick));
  const { drawn, settled } = useDrawn();
  return (
    <div className={`overflow-x-auto ${className}`}>
      <div
        role="img"
        aria-label={`Daily sick counts: ${reports.map((r) => `${r.date} ${r.sick}${r.flagged ? " (flagged)" : ""}`).join(", ")}`}
        className={`grid grid-flow-col grid-rows-[auto_auto] ${compact ? "auto-cols-[minmax(40px,1fr)]" : "auto-cols-[minmax(52px,1fr)]"}`}
      >
        {reports.flatMap((r, i) => [
          <div key={`${r.date}-bar`} className="flex flex-col items-center justify-end border-b border-line-strong" style={{ height: tallest + (compact ? 24 : 32) }}>
            <span className={`figure text-ink ${compact ? "text-[16px]" : "text-[22px]"}`}>
              <CountUp value={r.sick} />
            </span>
            <span
              className={`mt-1.5 block w-full rounded-t-[4px] transition-[height] duration-[900ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${compact ? "max-w-[20px]" : "max-w-[28px]"} ${r.flagged ? "bg-high" : "bg-navy-700"}`}
              style={{ height: drawn && r.sick > 0 ? Math.max(3, (r.sick / max) * tallest) : 0, transitionDelay: settled ? "0ms" : `${i * 70 + 150}ms` }}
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

/** The fold's key figure for the earlier outbreak, read from its own sentence ("12 cases of hepatitis A and E").
 *  If the sentence has another shape, the source's name stands in. */
function historySummary(history: NonNullable<HostelData["real_history"]>): string {
  const cases = /\((\d+) cases/.exec(history.text)?.[1];
  const disease = /reported an? (.+?) outbreak/.exec(history.text)?.[1];
  return cases && disease ? `${cases} cases of ${disease}` : history.source_label;
}

export default function HostelPage() {
  const { key } = useParams();
  const { data, loading, error } = useApi<HostelData>(key ? `/hostels/${key}` : null, 30000);
  const incidentRise = rise(2);

  return (
    <div>
      <Link to="/report?form=hostel" className="btn btn-ghost btn-sm -ml-3 mb-1 no-underline">
        <ArrowLeft size={16} aria-hidden /> Report intake
      </Link>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && (
          <>
            <div {...rise(0)}>
              <PageHeader title={data.name} lead={`${hostelPlace(data)}, ${data.residents} residents`} aside={<DataBadge simulated={data.is_simulated} />} />
            </div>
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
              <div {...rise(1)}>
                <Panel title="Children sick each day" aside={<span>{data.reports.length} day{data.reports.length === 1 ? "" : "s"} on record</span>}>
                  {data.reports.length === 0 ? (
                    <p className="text-sm text-muted">No daily counts have been filed</p>
                  ) : (
                    <DailyBars reports={data.reports} className="mt-2" />
                  )}
                  <div className="mt-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                    {data.latest?.flagged ? (
                      <p className="max-w-[64ch] text-[15px] font-semibold leading-[22px] text-high">Latest day: {data.latest.flag_reason}.</p>
                    ) : (
                      <span />
                    )}
                    <InfoTip label="When is a hostel flagged?" align="right">
                      Rule: {data.rule.rule_text}
                    </InfoTip>
                  </div>
                </Panel>
              </div>

              <div className="space-y-4">
                {/* Not folded: the incident is the one action here. Drawn like the reading groups under it. */}
                <section className={`${incidentRise.className} rounded-[16px] border border-line bg-card px-5 py-4`} style={incidentRise.style} aria-labelledby="incident-title">
                  <h2 id="incident-title" className="text-[18px] leading-6">
                    Incident
                  </h2>
                  {data.incident_id ? (
                    <>
                      <p className="mt-0.5 text-[14px] leading-5 text-muted">This hostel has {data.incident_status === "open" ? "an open" : `a ${data.incident_status}`} incident.</p>
                      <Link className="btn btn-primary btn-sm mt-3 no-underline" to={`/incidents/${data.incident_id}`}>
                        Open the incident <ArrowRight size={16} aria-hidden />
                      </Link>
                    </>
                  ) : (
                    <p className="mt-0.5 text-[14px] leading-5 text-muted">No incident has been opened for this hostel</p>
                  )}
                </section>
                {data.district_hostels && (
                  <div {...rise(3)}>
                    <ReadingGroup
                      title={`Hostels in ${data.district_hostels.district}`}
                      summary={`${data.district_hostels.hostels.toLocaleString("en-IN")} ST and SC hostels`}
                      aside={<DataBadge simulated={false} />}
                    >
                      <p className="figure text-[44px] text-ink">
                        <CountUp value={data.district_hostels.hostels} />
                      </p>
                      <p className="mt-2 text-[15px] leading-[22px] text-ink">
                        ST and SC hostels with {data.district_hostels.boarders.toLocaleString("en-IN")} boarders. The one above is invented; these are real.
                      </p>
                      <p className="mt-2 text-[13px] leading-5 text-muted">
                        <SourceLink href={data.district_hostels.url}>{data.district_hostels.label}</SourceLink>
                      </p>
                    </ReadingGroup>
                  </div>
                )}
                {data.real_history && (
                  <div {...rise(4)}>
                    <ReadingGroup title="The same district, earlier this year" summary={historySummary(data.real_history)} aside={<DataBadge simulated={false} />}>
                      <p className="text-[15px] leading-[22px] text-ink">{data.real_history.text}</p>
                      <p className="mt-2 text-[13px] leading-5 text-muted">
                        Outbreak id {data.real_history.outbreak_id}. <SourceLink href={data.real_history.source_url}>{data.real_history.source_label}</SourceLink>
                      </p>
                    </ReadingGroup>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </LoadState>
    </div>
  );
}
