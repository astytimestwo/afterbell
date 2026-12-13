import { ArrowRight, Check } from "lucide-react";
import { Link } from "react-router-dom";
import type { Severity, SignalResult } from "../lib/types";
import { DataBadge, ModeChip, SeverityTag } from "./Badges";

const EXPOSURE: Record<string, string> = {
  liquor: "Liquor",
  shared_meal: "Shared meal",
  water_source: "Water source",
  animal_bite: "Animal bite",
  none_known: "None known",
};

// A flagged outcome is tinted by its severity; the SeverityTag inside it carries the word.
const TINT: Partial<Record<Severity, string>> = {
  critical: "bg-critical-soft",
  high: "bg-high-soft",
  moderate: "bg-moderate-soft",
};

const LABELS = ["Place", "People ill", "Deaths", "Exposure", "Setting", "Onset"];

/** A field the reader found, or did not (`missing`), or has not read yet (no value). */
type Field = { label: string; value?: string; missing?: boolean };

function Blank() {
  return (
    <>
      <span aria-hidden>—</span>
      <span className="sr-only">Not read yet</span>
    </>
  );
}

/** The fields read from a report, always in the same grid, so the empty state shows the shape of the answer. */
function Fields({ fields, symptoms }: { fields: Field[]; symptoms?: string[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
      {fields.map((field) => (
        <div key={field.label} className="min-w-0">
          <dt className="text-[13px] leading-[18px] text-muted">{field.label}</dt>
          <dd className={`mt-0.5 text-base leading-6 ${field.value === undefined ? "text-faint" : field.missing ? "text-muted" : "font-semibold text-ink"}`}>
            {field.value ?? <Blank />}
          </dd>
        </div>
      ))}
      <div className="col-span-2 sm:col-span-3">
        <dt className="text-[13px] leading-[18px] text-muted">Symptoms, normalised</dt>
        <dd className="mt-1 flex flex-wrap gap-1.5 text-base leading-6">
          {symptoms === undefined ? (
            <span className="text-faint">
              <Blank />
            </span>
          ) : symptoms.length === 0 ? (
            <span className="text-muted">None recognised</span>
          ) : (
            symptoms.map((s) => (
              <span key={s} className="chip bg-raised text-ink">
                {s.replace(/_/g, " ")}
              </span>
            ))
          )}
        </dd>
      </div>
    </dl>
  );
}

/** The same grid with nothing read yet: a dash for every field. */
export function SignalResultBlank() {
  return <Fields fields={LABELS.map((label) => ({ label }))} />;
}

const sentence = (value: string) => {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** What the hub made of one report: the fields it read, the rule that fired, where it went. */
export function SignalResultCard({ result }: { result: SignalResult }) {
  const f = result.extracted;
  const place = [result.block ? `${result.block} block` : null, result.district].filter(Boolean).join(", ");
  const fields: Field[] = [
    { label: "Place", value: place || "Not found", missing: !place },
    { label: "People ill", value: f.number_ill === null ? "Not stated" : String(f.number_ill), missing: f.number_ill === null },
    { label: "Deaths", value: f.deaths === null ? "None reported" : String(f.deaths), missing: f.deaths === null },
    { label: "Exposure", value: EXPOSURE[f.exposure] ?? f.exposure, missing: f.exposure === "none_known" },
    { label: "Setting", value: f.setting === "unknown" ? "Not stated" : sentence(f.setting), missing: f.setting === "unknown" },
    { label: "Onset", value: f.onset_text ?? "Not stated", missing: f.onset_text === null },
  ];
  const tint = (result.severity && TINT[result.severity]) || "bg-raised";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <DataBadge simulated />
        <ModeChip>{result.extraction_mode === "llm" ? "Read by LLM through the gateway" : "Rule-based mode"}</ModeChip>
        <ModeChip tone={result.stored ? "live" : "plain"}>{result.stored ? "Stored" : "Dry run, nothing stored"}</ModeChip>
        {result.redactions.length > 0 && <ModeChip>Masked before reading: {result.redactions.map((r) => `${r.count} ${r.kind}`).join(", ")}</ModeChip>}
      </div>

      <Fields fields={fields} symptoms={f.symptoms} />

      {result.flagged && result.rule ? (
        <div className={`rounded-[12px] p-4 ${tint}`}>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
            {result.severity && <SeverityTag severity={result.severity} />}
            <h3 className="text-[17px] leading-6">{result.rule.label}</h3>
            <ModeChip>{result.rule.basis}</ModeChip>
          </div>
          <ul className="mt-3 space-y-1.5">
            {result.rule.matched.map((line) => (
              <li key={line} className="flex gap-2 text-[15px] leading-[22px] text-ink">
                <Check size={16} className="mt-[3px] shrink-0 text-muted" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          {result.incident_id ? (
            <div className="mt-4">
              <p className="text-sm text-ink">
                <span className="text-muted">{result.incident_created ? "Opened" : "Joined"} incident:</span> {result.incident_title}
              </p>
              <Link className="btn btn-primary btn-sm mt-2.5 no-underline" to={`/incidents/${result.incident_id}`}>
                Open the incident <ArrowRight size={16} aria-hidden />
              </Link>
            </div>
          ) : (
            !result.stored && <p className="mt-4 text-sm text-muted">Submitting this report would open or join an incident.</p>
          )}
        </div>
      ) : (
        <p className="rounded-[12px] bg-raised p-4 text-[15px] leading-[22px] text-ink">
          No rule fired. {result.stored ? "The report is stored and counts toward the community-cluster rule for its block." : ""}
        </p>
      )}

      {result.routing && (
        <div>
          <p className="text-[15px] font-semibold leading-[22px] text-ink">{result.routing.summary}</p>
          {result.routing.facilities.length > 0 && (
            // Ranked by distance, so the order is the point: a numbered list.
            <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-[15px] leading-[22px] marker:font-semibold marker:text-faint">
              {result.routing.facilities.slice(0, 3).map((r, i) => (
                <li key={`${r.facility}-${i}`} className="pl-1">
                  <span className="text-ink">
                    {r.facility}, {r.district}
                  </span>
                  <span className="block text-[13px] leading-5 text-muted">
                    {r.distance_km !== null ? `${Math.round(r.distance_km)} km. ` : ""}
                    {r.item_label}: {r.units}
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
