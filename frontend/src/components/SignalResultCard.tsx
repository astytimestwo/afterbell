import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import type { SignalResult } from "../lib/types";
import { DataBadge, ModeChip, SeverityTag } from "./Badges";

const EXPOSURE: Record<string, string> = {
  liquor: "Liquor",
  shared_meal: "Shared meal",
  water_source: "Water source",
  animal_bite: "Animal bite",
  none_known: "None known",
};

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}

/** What the hub made of one report: the fields it read, the rule that fired, where it went. */
export function SignalResultCard({ result }: { result: SignalResult }) {
  const f = result.extracted;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <DataBadge simulated />
        <ModeChip>{result.extraction_mode === "llm" ? "Read by LLM through the gateway" : "Rule-based mode"}</ModeChip>
        <ModeChip tone={result.stored ? "live" : "plain"}>{result.stored ? "Stored" : "Dry run, nothing stored"}</ModeChip>
        {result.redactions.length > 0 && <ModeChip>Masked before reading: {result.redactions.map((r) => `${r.count} ${r.kind}`).join(", ")}</ModeChip>}
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        <Cell label="Place" value={[result.block ? `${result.block} block` : null, result.district].filter(Boolean).join(", ") || "Not found"} />
        <Cell label="People ill" value={f.number_ill === null ? "Not stated" : String(f.number_ill)} />
        <Cell label="Deaths" value={f.deaths === null ? "None reported" : String(f.deaths)} />
        <Cell label="Exposure" value={EXPOSURE[f.exposure] ?? f.exposure} />
        <Cell label="Setting" value={f.setting === "unknown" ? "Not stated" : f.setting} />
        <Cell label="Onset" value={f.onset_text ?? "Not stated"} />
        <div className="col-span-2 sm:col-span-3">
          <dt className="text-xs text-muted">Symptoms, normalised</dt>
          <dd className="mt-1 flex flex-wrap gap-1.5">
            {f.symptoms.length === 0 ? (
              <span className="text-sm text-ink">None recognised</span>
            ) : (
              f.symptoms.map((s) => (
                <span key={s} className="rounded-[3px] bg-navy-50 px-1.5 py-0.5 text-xs font-medium text-navy">
                  {s.replace(/_/g, " ")}
                </span>
              ))
            )}
          </dd>
        </div>
      </dl>

      {result.flagged && result.rule ? (
        <div className="rounded border border-navy bg-navy-50 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {result.severity && <SeverityTag severity={result.severity} />}
            <p className="text-sm font-semibold text-navy">{result.rule.label}</p>
            <ModeChip>{result.rule.basis}</ModeChip>
          </div>
          <ul className="mt-2 space-y-1">
            {result.rule.matched.map((line) => (
              <li key={line} className="flex gap-2 text-[13px] text-ink">
                <Check size={15} className="mt-0.5 shrink-0 text-accent-ink" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          {result.incident_id ? (
            <p className="mt-2 text-sm">
              {result.incident_created ? "Opened" : "Joined"} incident:{" "}
              <Link className="link font-medium" to={`/incidents/${result.incident_id}`}>
                {result.incident_title}
              </Link>
            </p>
          ) : (
            !result.stored && <p className="mt-2 text-[13px] text-muted">Submitting this report would open or join an incident.</p>
          )}
        </div>
      ) : (
        <p className="rounded border border-line bg-paper px-3 py-2.5 text-sm text-ink">
          No rule fired. {result.stored ? "The report is stored and counts toward the community-cluster rule for its block." : ""}
        </p>
      )}

      {result.routing && (
        <div>
          <p className="text-sm font-medium text-ink">{result.routing.summary}</p>
          {result.routing.facilities.length > 0 && (
            <ol className="mt-2 space-y-1.5">
              {result.routing.facilities.slice(0, 3).map((r, i) => (
                <li key={`${r.facility}-${i}`} className="border-l-2 border-navy-200 pl-3 text-[13px] text-ink">
                  {r.facility}, {r.district}
                  <span className="text-muted">
                    {r.distance_km !== null ? `, ${Math.round(r.distance_km)} km` : ""}. {r.item_label}: {r.units}
                    {Object.entries(r.also).map(([k, v]) => `; ${k.replace(/_/g, " ")}: ${v}`)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
