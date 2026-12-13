import { ArrowRight, Check } from "lucide-react";
import { useRef } from "react";
import { Link } from "react-router-dom";
import type { Routing, Severity, SignalResult } from "../lib/types";
import { DataBadge, ModeChip, SeverityTag } from "./Badges";
import { ReadingGroup } from "./Focus";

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

/** How a report was read, in words. The sheet that holds the card shows it in its title row. */
export function extractionLabel(mode: SignalResult["extraction_mode"]): string {
  return mode === "llm" ? "Read by LLM through the gateway" : "Rule-based mode";
}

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
                {sentence(s)}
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

function sentence(value: string): string {
  const text = value.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The fold's one key fact: how many sites are listed, and whether no site holds the key item. */
function sites(routing: Routing) {
  const shown = Math.min(3, routing.facilities.length);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {shown === 0 ? "No sites listed" : `${shown} site${shown === 1 ? "" : "s"}`}
      {routing.gap && <ModeChip tone="warn">Stock gap</ModeChip>}
    </span>
  );
}

/** What the hub made of one report: the fields it read, the rule that fired, where it would go. */
export function SignalResultCard({ result }: { result: SignalResult }) {
  const f = result.extracted;
  const place = [result.block ? `${result.block} block` : null, result.district].filter(Boolean).join(", ");
  const fields: Field[] = [
    { label: "Place", value: place || "Not found", missing: !place },
    { label: "People ill", value: f.number_ill === null ? "Not stated" : String(f.number_ill), missing: f.number_ill === null },
    { label: "Deaths", value: f.deaths === null ? "None reported" : String(f.deaths), missing: f.deaths === null },
    { label: "Exposure", value: EXPOSURE[f.exposure] ?? f.exposure, missing: f.exposure === "none_known" },
    { label: "Setting", value: f.setting === "unknown" ? "Not stated" : sentence(f.setting), missing: f.setting === "unknown" },
    { label: "Onset", value: f.onset_text === null ? "Not stated" : sentence(f.onset_text), missing: f.onset_text === null },
  ];
  const tint = (result.severity && TINT[result.severity]) || "bg-raised";
  const fold = useRef<HTMLDivElement>(null);
  const reveal = (open: boolean) => {
    if (!open) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // After the kit's 300 ms opening, so the full height is known.
    window.setTimeout(() => fold.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" }), 320);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <DataBadge simulated />
        <ModeChip tone={result.stored ? "live" : "plain"}>{result.stored ? "Stored" : "Dry run, nothing stored"}</ModeChip>
        {result.redactions.length > 0 && <ModeChip>Masked before reading: {result.redactions.map((r) => `${r.count} ${r.kind}`).join(", ")}</ModeChip>}
      </div>

      <Fields fields={fields} symptoms={f.symptoms} />

      {result.flagged && result.rule ? (
        // The answer to "what happens now". It rings once as it arrives.
        <div className={`ring-out rounded-[14px] p-5 ${tint}`}>
          <div className="flex flex-wrap items-center gap-2">
            {result.severity && <SeverityTag severity={result.severity} />}
            <ModeChip>{result.rule.basis}</ModeChip>
          </div>
          <h3 className="mt-2.5 text-[22px] leading-7">{result.rule.label}</h3>
          <ul className="mt-3 space-y-1.5">
            {result.rule.matched.map((line) => (
              <li key={line} className="flex gap-2 text-[15px] leading-[22px] text-ink">
                <Check size={16} className="mt-[3px] shrink-0 text-muted" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          {result.incident_id ? (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Link className="btn btn-primary btn-sm no-underline" to={`/incidents/${result.incident_id}`}>
                Open the incident <ArrowRight size={16} aria-hidden />
              </Link>
              <p className="min-w-0 text-sm text-ink">
                <span className="text-muted">{result.incident_created ? "Opened" : "Joined"} incident:</span> {result.incident_title}
              </p>
            </div>
          ) : (
            !result.stored && <p className="mt-4 text-sm text-muted">Submitting this report would open or join an incident.</p>
          )}
        </div>
      ) : (
        <p className="rounded-[14px] bg-raised p-5 text-[15px] leading-[22px] text-ink">
          No rule fired. {result.stored ? "The report is stored and counts toward the community-cluster rule for its block." : ""}
        </p>
      )}

      {result.routing && (
        // The fold sits low in the sheet, so once it opens it scrolls itself into view (clear of the sticky foot).
        <div ref={fold} className="scroll-mb-14">
          <ReadingGroup variant="inline" level={3} title="Where it would go" summary={sites(result.routing)} onOpenChange={reveal}>
            <p className="text-[15px] leading-[22px] text-ink">{result.routing.summary}</p>
            {result.routing.facilities.length > 0 && (
              // In the server's order (the key item first, then by distance), so a numbered list.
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
          </ReadingGroup>
        </div>
      )}
    </div>
  );
}
