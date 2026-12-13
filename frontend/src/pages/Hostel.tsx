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
  district_hostels: { district: string; hostels: number; boarders: number; label: string; url: string; note: string } | null;
};

const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export default function HostelPage() {
  const { key } = useParams();
  const { data, loading, error } = useApi<HostelData>(key ? `/hostels/${key}` : null, 30000);
  const max = Math.max(4, ...(data?.reports.map((r) => r.sick) ?? [0]));

  return (
    <div>
      <Link to="/report" className="mb-3 inline-flex items-center gap-2 text-sm text-muted no-underline hover:text-ink">
        <ArrowLeft size={16} aria-hidden /> Report intake
      </Link>
      <LoadState loading={loading && !data} error={data ? null : error}>
        {data && (
          <>
            <PageHeader
              title={data.name}
              lead={`${data.block ? `${data.block} block, ` : ""}${data.district} district, ${data.residents} residents`}
              aside={<DataBadge simulated={data.is_simulated} />}
            />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
              <Panel title="Children sick each day" aside={<span>{data.reports.length} day{data.reports.length === 1 ? "" : "s"} on record</span>}>
                {data.reports.length === 0 ? (
                  <p className="text-sm text-muted">No daily counts have been filed</p>
                ) : (
                  <div className="overflow-x-auto">
                    <div className="flex min-w-[360px] max-w-xl items-end gap-2" style={{ height: 220 }} role="img" aria-label={`Daily sick counts: ${data.reports.map((r) => `${r.date} ${r.sick}`).join(", ")}`}>
                      {data.reports.map((r) => (
                        <div key={r.date} className="flex h-full flex-1 flex-col items-center justify-end">
                          <span className={`tabular text-sm font-medium ${r.flagged ? "text-high" : "text-ink"}`}>{r.sick}</span>
                          <div
                            className={`mt-1 w-full max-w-[52px] rounded-t-xs ${r.flagged ? "bg-high" : "bg-navy-200"}`}
                            style={{ height: `${Math.max(3, (r.sick / max) * 150)}px` }}
                          />
                          <span className="mt-2 text-xs text-muted">{dayFormat.format(new Date(`${r.date}T00:00:00Z`))}</span>
                          <span className={`h-4 text-xs font-medium ${r.flagged ? "text-high" : "text-transparent"}`}>{r.flagged ? "Flagged" : "."}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <p className="mt-3 border-t border-line pt-3 text-sm text-muted">Rule: {data.rule.rule_text}</p>
                {data.latest?.flagged && <p className="mt-2 text-sm font-medium text-high">Latest day: {data.latest.flag_reason}.</p>}
              </Panel>

              <div className="space-y-4">
                <Panel title="Incident">
                  {data.incident_id ? (
                    <p className="text-sm text-ink">
                      This hostel has an {data.incident_status} incident.{" "}
                      <Link className="link font-medium" to={`/incidents/${data.incident_id}`}>
                        Open it
                      </Link>
                    </p>
                  ) : (
                    <p className="text-sm text-muted">No incident has been opened for this hostel</p>
                  )}
                </Panel>
                {data.district_hostels && (
                  <Panel title={`Hostels in ${data.district_hostels.district}`} aside={<DataBadge simulated={false} />}>
                    <p className="text-sm leading-relaxed text-ink">
                      <span className="tabular font-display text-2xl font-medium">{data.district_hostels.hostels}</span> ST and SC hostels with{" "}
                      {data.district_hostels.boarders.toLocaleString("en-IN")} boarders. The one above is invented; these are real.
                    </p>
                    <p className="mt-2 text-xs text-muted">
                      <SourceLink href={data.district_hostels.url}>{data.district_hostels.label}</SourceLink>
                    </p>
                  </Panel>
                )}
                {data.real_history && (
                  <Panel title="The same district, earlier this year" aside={<DataBadge simulated={false} />}>
                    <p className="text-sm leading-relaxed text-ink">{data.real_history.text}</p>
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
