import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { DataBadge, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Panel } from "../components/Panel";
import { useApi } from "../lib/api";

type HostelData = {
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
};

const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export default function HostelPage() {
  const { key } = useParams();
  const { data, loading, error } = useApi<HostelData>(key ? `/hostels/${key}` : null, 30000);
  const max = Math.max(4, ...(data?.reports.map((r) => r.sick) ?? [0]));

  return (
    <div>
      <Link to="/report" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted no-underline hover:text-navy">
        <ArrowLeft size={15} aria-hidden /> Report intake
      </Link>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && (
          <>
            <PageHeader
              title={data.name}
              lead={`${data.block ? `${data.block} block, ` : ""}${data.district} district. ${data.residents} residents.`}
              aside={<DataBadge simulated={data.is_simulated} />}
            />
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <Panel title="Children sick, last 14 days" aside={<DataBadge simulated />}>
                {data.reports.length === 0 ? (
                  <p className="text-sm text-muted">No daily counts have been filed.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="flex min-w-[360px] items-end gap-2" style={{ height: 220 }} role="img" aria-label={`Daily sick counts: ${data.reports.map((r) => `${r.date} ${r.sick}`).join(", ")}`}>
                      {data.reports.map((r) => (
                        <div key={r.date} className="flex h-full flex-1 flex-col items-center justify-end">
                          <span className={`tabular text-sm font-semibold ${r.flagged ? "text-high" : "text-navy"}`}>{r.sick}</span>
                          <div
                            className={`mt-1 w-full max-w-[52px] rounded-t-[3px] ${r.flagged ? "bg-high" : "bg-navy-200"}`}
                            style={{ height: `${Math.max(3, (r.sick / max) * 150)}px` }}
                          />
                          <span className="mt-1.5 text-[11px] text-muted">{dayFormat.format(new Date(`${r.date}T00:00:00Z`))}</span>
                          <span className={`h-4 text-[11px] font-semibold ${r.flagged ? "text-high" : "text-transparent"}`}>{r.flagged ? "Flagged" : "."}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <p className="mt-3 border-t border-line pt-3 text-[13px] text-muted">Rule: {data.rule.rule_text}</p>
                {data.latest?.flagged && <p className="mt-1.5 text-sm font-medium text-high">Latest day: {data.latest.flag_reason}.</p>}
              </Panel>

              <div className="space-y-5">
                <Panel title="Incident">
                  {data.incident_id ? (
                    <p className="text-sm text-ink">
                      This hostel has an {data.incident_status} incident.{" "}
                      <Link className="link font-medium" to={`/incidents/${data.incident_id}`}>
                        Open it
                      </Link>
                    </p>
                  ) : (
                    <p className="text-sm text-muted">No incident has been opened for this hostel.</p>
                  )}
                </Panel>
                {data.real_history && (
                  <Panel title="The same district, earlier this year" aside={<DataBadge simulated={false} />}>
                    <p className="text-sm leading-relaxed text-ink">{data.real_history.text.replace(/^Real:\s*/, "")}</p>
                    <p className="mt-2 text-xs text-muted">
                      Outbreak id {data.real_history.outbreak_id}. <SourceLink href={data.real_history.source_url}>{data.real_history.source_label}</SourceLink>
                    </p>
                  </Panel>
                )}
              </div>
            </div>
          </>
        )}
      </LoadState>
    </div>
  );
}
