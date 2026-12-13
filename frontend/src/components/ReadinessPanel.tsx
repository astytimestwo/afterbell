import { TriangleAlert } from "lucide-react";
import type { ReadinessPanelData } from "../lib/types";
import { BandTag, DataBadge, SourceLink } from "./Badges";

function FactorRow({ label, points, max, detail, basis }: { label: string; points: number; max: number; detail: string; basis: string }) {
  const share = max > 0 ? Math.max(0, Math.min(1, points / max)) : 0;
  return (
    <li className="py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink">{label}</span>
        <span className="tabular shrink-0 text-sm font-medium text-ink">
          {points} <span className="font-normal text-muted">of {max}</span>
        </span>
      </div>
      <div className="mt-2 h-1 rounded-full bg-raised" aria-hidden>
        <div className="h-1 rounded-full bg-navy-500" style={{ width: `${share * 100}%` }} />
      </div>
      <p className="mt-2 text-xs leading-snug text-muted">
        {detail} <span className="whitespace-nowrap font-medium text-muted">Basis: {basis.toLowerCase()}.</span>
      </p>
    </li>
  );
}

/** Can this place treat this hazard today? Score, the items that matter, and every factor behind the score. */
export function ReadinessPanel({ panel, compact = false }: { panel: ReadinessPanelData; compact?: boolean }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted">
            {panel.label}
            {panel.district ? `, ${panel.district}` : ""}
          </p>
          <p className="tabular font-display text-[28px] font-medium leading-none text-ink">
            {panel.score}
            <span className="ml-1 text-lg font-medium text-muted">of 100</span>
          </p>
        </div>
        <BandTag band={panel.band} />
      </div>

      {panel.gap && panel.gap_text && (
        <div className="rounded-md border border-dashed border-critical bg-critical-soft px-3 py-3" role="alert">
          <p className="flex items-start gap-2 text-sm font-medium text-critical">
            <TriangleAlert size={16} className="mt-1 shrink-0" aria-hidden />
            <span>{panel.gap_text}</span>
          </p>
          <p className="mt-1 pl-6 text-xs text-critical">
            <DataBadge simulated className="mr-2 align-middle" />
            Stock figures in this prototype are simulated
          </p>
        </div>
      )}
      {(panel.real_facts ?? (panel.real_fact ? [{ ...panel.real_fact, secondary: false }] : [])).map((fact) => (
        <p key={fact.text} className="border-l-2 border-ink pl-3 text-sm leading-snug text-ink">
          <DataBadge simulated={false} className="mr-2 align-middle" />
          {fact.text} {fact.secondary ? "Secondary source:" : fact.sources.length > 1 ? "Sources:" : "Source:"}{" "}
          {fact.sources.map((source, index) => (
            <span key={source.url}>
              {index > 0 ? "; " : ""}
              <SourceLink href={source.url}>{source.label}</SourceLink>
            </span>
          ))}
          .
        </p>
      ))}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[320px] text-left text-sm">
          <caption className="sr-only">Stock that matters for this hazard</caption>
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Item</th>
              <th className="whitespace-nowrap py-2 pr-3 text-right font-medium">In {panel.reach_km} km</th>
              <th className="whitespace-nowrap py-2 pr-3 text-right font-medium">In state</th>
              <th className="py-2 font-medium">Nearest stocked site</th>
            </tr>
          </thead>
          <tbody>
            {panel.items.map((item) => (
              <tr key={item.item} className="border-b border-line last:border-0">
                <td className="py-2 pr-3 font-medium text-ink">{item.label}</td>
                <td className={`tabular py-2 pr-3 text-right font-medium ${item.units_in_reach === 0 ? "text-critical" : "text-ink"}`}>
                  {item.units_in_reach}
                  {item.units_in_reach === 0 && <span className="ml-1 font-medium">none</span>}
                </td>
                <td className={`tabular py-2 pr-3 text-right ${item.units_statewide === 0 ? "font-medium text-critical" : "text-ink"}`}>
                  {item.units_statewide}
                </td>
                <td className="py-2 text-ink">
                  {item.nearest ? (
                    <>
                      {item.nearest.facility}
                      <span className="text-muted">
                        {item.nearest.distance_km !== null ? `, ${Math.round(item.nearest.distance_km)} km` : ""}, {item.nearest.units} units
                      </span>
                    </>
                  ) : (
                    <span className="font-medium text-critical">None in the state</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        <DataBadge simulated className="mr-2 align-middle" />
        All stock figures. Hospital names and locations are real (OpenStreetMap). Distances are straight-line.
      </p>

      {!compact && (
        <div>
          <h3 className="text-sm font-medium">How the score is built</h3>
          <ul className="mt-1 divide-y divide-line">
            {panel.factors.map((f) => (
              <FactorRow key={f.key} label={f.label} points={f.points} max={f.max} detail={f.detail} basis={f.basis} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
