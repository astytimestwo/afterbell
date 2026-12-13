import { TriangleAlert } from "lucide-react";
import type { ReadinessPanelData } from "../lib/types";
import { BandTag, DataBadge, SourceLink } from "./Badges";
import { CountUp, ReadingGroup } from "./Focus";

function FactorRow({ label, points, max, detail, basis }: { label: string; points: number; max: number; detail: string; basis: string }) {
  const share = max > 0 ? Math.max(0, Math.min(1, points / max)) : 0;
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[14px] font-medium leading-5 text-ink">{label}</span>
        <span className="tabular shrink-0 text-[14px] font-semibold leading-5 text-ink">
          {points} <span className="font-normal text-muted">of {max}</span>
        </span>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-raised" aria-hidden>
        <div className="h-full rounded-full bg-navy-500" style={{ width: `${share * 100}%` }} />
      </div>
      <p className="mt-2 text-[13px] leading-[19px] text-muted">
        {detail} <span className="font-medium">Basis: {basis.toLowerCase()}.</span>
      </p>
    </li>
  );
}

/** Can this place treat this hazard today? The score, the gap if there is one and the stock that matters stay in view;
 *  the sourced facts and the factors behind the score wait in folds. It carries its own provenance, so it reads right
 *  in any sheet about 400 px wide or wider. */
export function ReadinessPanel({
  panel,
  compact = false,
  named = true,
}: {
  panel: ReadinessPanelData;
  compact?: boolean;
  /** Off where the sheet's own title already names the hazard and the place. */
  named?: boolean;
}) {
  const facts = panel.real_facts ?? (panel.real_fact ? [{ ...panel.real_fact, secondary: false }] : []);
  return (
    <div className="space-y-5">
      <div>
        {named && (
          <p className="mb-1 text-[13px] leading-5 text-muted">
            {panel.label}
            {panel.district ? `, ${panel.district}` : ""}
          </p>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="flex items-baseline gap-2 text-ink">
            <span className="figure text-[44px]">
              <CountUp value={panel.score} />
            </span>
            <span className="text-[17px] leading-6 text-muted">of 100</span>
          </p>
          <BandTag band={panel.band} />
        </div>
      </div>

      {panel.gap && panel.gap_text && (
        <div className="rounded-[12px] bg-critical-soft p-4" role="alert">
          <p className="flex items-start gap-2.5 text-[16px] font-semibold leading-[22px] text-critical">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden />
            <span>{panel.gap_text}</span>
          </p>
          <p className="mt-2 pl-7 text-[13px] leading-6 text-muted">
            <DataBadge simulated className="mr-2" />
            Stock figures in this prototype are simulated
          </p>
        </div>
      )}

      <div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[300px] text-left text-[14px] leading-5">
            <caption className="sr-only">Stock that matters for this hazard</caption>
            <thead className="text-[13px] text-muted">
              <tr className="border-b border-line">
                <th className="py-2 pr-3 font-medium">Item</th>
                <th className="whitespace-nowrap py-2 pr-3 text-right font-medium">In {panel.reach_km} km</th>
                <th className="whitespace-nowrap py-2 pr-3 text-right font-medium">In state</th>
                <th className="py-2 font-medium">Nearest stocked site</th>
              </tr>
            </thead>
            <tbody>
              {panel.items.map((item) => (
                <tr key={item.item} className="border-b border-line align-top last:border-0">
                  <td className="py-2.5 pr-3 font-medium text-ink">{item.label}</td>
                  <td className={`tabular whitespace-nowrap py-2.5 pr-3 text-right font-semibold ${item.units_in_reach === 0 ? "text-critical" : "text-ink"}`}>
                    {item.units_in_reach}
                    {item.units_in_reach === 0 && <span className="ml-1">none</span>}
                  </td>
                  <td className={`tabular py-2.5 pr-3 text-right ${item.units_statewide === 0 ? "font-semibold text-critical" : "text-ink"}`}>
                    {item.units_statewide}
                  </td>
                  <td className="py-2.5 text-ink">
                    {item.nearest ? (
                      <>
                        {item.nearest.facility}
                        <span className="text-muted">
                          {item.nearest.distance_km !== null ? `, ${Math.round(item.nearest.distance_km)} km` : ""}, {item.nearest.units} units
                        </span>
                      </>
                    ) : (
                      <span className="font-semibold text-critical">None in the state</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* One line of provenance for the table; that distances are straight-line waits with the factors. */}
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] leading-5 text-muted">
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <DataBadge simulated />
            stock figures
          </span>
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <DataBadge simulated={false} />
            hospitals (OpenStreetMap)
          </span>
        </p>
      </div>

      {(facts.length > 0 || !compact) && (
        <div className="space-y-1">
          {facts.length > 0 && (
            <ReadingGroup
              variant="inline"
              level={3}
              title={facts.length === 1 ? "1 fact from a published source" : `${facts.length} facts from published sources`}
              aside={<DataBadge simulated={false} />}
            >
              <ul className="space-y-3 pt-1">
                {facts.map((fact) => (
                  <li key={fact.text} className="text-[14px] leading-[21px] text-ink">
                    {fact.text}
                    <span className="mt-1 block text-[13px] leading-[19px] text-muted">
                      {fact.secondary ? "Secondary source:" : fact.sources.length > 1 ? "Sources:" : "Source:"}{" "}
                      {fact.sources.map((source, index) => (
                        <span key={source.url}>
                          {index > 0 ? "; " : ""}
                          <SourceLink href={source.url}>{source.label}</SourceLink>
                        </span>
                      ))}
                      .
                    </span>
                  </li>
                ))}
              </ul>
            </ReadingGroup>
          )}
          {!compact && (
            <ReadingGroup variant="inline" level={3} title="How the score is built">
              <ul className="space-y-5 pt-2">
                {panel.factors.map((f) => (
                  <FactorRow key={f.key} label={f.label} points={f.points} max={f.max} detail={f.detail} basis={f.basis} />
                ))}
              </ul>
              <p className="mt-4 text-[13px] leading-5 text-muted">Distances are straight-line.</p>
            </ReadingGroup>
          )}
        </div>
      )}
    </div>
  );
}
