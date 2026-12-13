import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BandTag, DataBadge } from "../components/Badges";
import { DistrictMap, type MapMode } from "../components/DistrictMap";
import { LoadState, PageHeader, Panel } from "../components/Panel";
import { ReadinessPanel } from "../components/ReadinessPanel";
import { useApi } from "../lib/api";
import type { DistrictSummary, ReadinessBoard, ReadinessBoardRow } from "../lib/types";

type Hazard = ReadinessBoard["hazards"][number];
type Sort = { by: "name"; dir: "asc" | "desc" } | { by: "score"; hazard: string; dir: "asc" | "desc" };

const DEFAULT_DISTRICT = "Balasore";
const DEFAULT_HAZARD = "methanol";
const MAP_MODES: readonly string[] = ["methanol", "snakebite", "outbreak"];
// Tailwind's xl breakpoint: from here the breakdown sits beside the table, below it underneath.
const SIDE_BY_SIDE = "(min-width: 80rem)";

function isMapMode(key: string): key is MapMode {
  return MAP_MODES.includes(key);
}

function sortRows(rows: ReadinessBoardRow[], sort: Sort): ReadinessBoardRow[] {
  const byName = (a: ReadinessBoardRow, b: ReadinessBoardRow) => a.district.localeCompare(b.district, "en");
  const out = [...rows];
  if (sort.by === "name") {
    out.sort((a, b) => (sort.dir === "asc" ? byName(a, b) : byName(b, a)));
  } else {
    const score = (row: ReadinessBoardRow) => row.hazards[sort.hazard]?.score ?? 0;
    out.sort((a, b) => (sort.dir === "asc" ? score(a) - score(b) : score(b) - score(a)) || byName(a, b));
  }
  return out;
}

function sortSentence(sort: Sort, hazards: Hazard[]): string {
  if (sort.by === "name") return `Sorted by district name, ${sort.dir === "asc" ? "A to Z" : "Z to A"}`;
  const label = hazards.find((h) => h.key === sort.hazard)?.label ?? sort.hazard;
  return `Sorted by ${label.toLowerCase()} score, ${sort.dir === "asc" ? "lowest first" : "highest first"}`;
}

function bandCounts(rows: ReadinessBoardRow[], hazard: string): { ready: number; partly: number; not: number } {
  const counts = { ready: 0, partly: 0, not: 0 };
  for (const row of rows) {
    const band = row.hazards[hazard]?.band;
    if (band === "Ready") counts.ready += 1;
    else if (band === "Partly ready") counts.partly += 1;
    else if (band === "Not ready") counts.not += 1;
  }
  return counts;
}

/** A column header that sorts. The state is said in words, never shown by an arrow alone. */
function SortButton({ label, state, action, onClick }: { label: string; state: string | null; action: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={action}
      className={`-mx-1 rounded px-1 py-0.5 text-left ${state ? "text-ink" : "text-muted hover:text-ink"}`}
    >
      <span className={`underline decoration-dotted underline-offset-[3px] ${state ? "font-medium decoration-navy-500" : "decoration-line-strong"}`}>
        {label}
      </span>
      {state && (
        <span className="block text-xs font-normal text-muted" aria-hidden>
          {state}
        </span>
      )}
    </button>
  );
}

function BoardLegend({ board }: { board: ReadinessBoard }) {
  return (
    <Panel title="How to read this board">
      <p className="text-sm text-ink">{board.note}</p>
      <div className="mt-3 grid gap-4 border-t border-line pt-3 sm:grid-cols-2">
        <div>
          <h3 className="text-sm font-medium">Bands</h3>
          {/* Cut-offs follow band() in backend/app/services/readiness.py. */}
          <ul className="mt-2 space-y-2 text-sm text-ink">
            <li className="flex flex-wrap items-center gap-2">
              <BandTag band="Ready" /> a score of 70 or more out of 100
            </li>
            <li className="flex flex-wrap items-center gap-2">
              <BandTag band="Partly ready" /> a score from 40 to 69
            </li>
            <li className="flex flex-wrap items-center gap-2">
              <BandTag band="Not ready" /> a score under 40
            </li>
          </ul>
          <p className="mt-2 text-xs leading-snug text-muted">
            Each score adds four factors: the key treatment within {board.reach_km} km, the distance to the nearest site that has it, support
            capacity within {board.reach_km} km, and seasonal risk this month. Open a score to see the points for each.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-medium">What is real and what is simulated</h3>
          <ul className="mt-2 space-y-2 text-sm leading-snug text-ink">
            <li>
              <DataBadge simulated className="mr-2 align-middle" />
              Every stock figure, and every score and band built from them.
            </li>
            <li>
              <DataBadge simulated={false} className="mr-2 align-middle" />
              Hospital names and locations (OpenStreetMap), district boundaries, the outbreak reports behind the seasonal factor for outbreak
              illness, and the Simulia fact.
            </li>
            <li className="text-muted">The seasonal weighting for snakebite is an assumption, and its breakdown says so.</li>
          </ul>
        </div>
      </div>
    </Panel>
  );
}

export default function Readiness() {
  const board = useApi<ReadinessBoard>("/readiness");
  const [params, setParams] = useSearchParams();
  const [sort, setSort] = useState<Sort>({ by: "name", dir: "asc" });
  const detailRef = useRef<HTMLDivElement>(null);

  const data = board.data;
  const sorted = useMemo(() => sortRows(data?.districts ?? [], sort), [data, sort]);
  const mapDistricts = useMemo<DistrictSummary[]>(
    () =>
      (data?.districts ?? []).map((row) => ({
        district: row.district,
        lat: row.lat,
        lon: row.lon,
        open_incidents: 0,
        worst_severity: null,
        incident_ids: [],
        readiness: Object.fromEntries(Object.entries(row.hazards).map(([key, cell]) => [key, { score: cell.score, band: cell.band }])),
      })),
    [data],
  );

  const select = (district: string, hazard: string, reveal: boolean) => {
    setParams({ district, hazard }, { replace: true });
    // On narrow screens the breakdown is below the table: bring it into view.
    if (reveal && !window.matchMedia(SIDE_BY_SIDE).matches) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      detailRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    }
  };

  const sortByName = () => setSort((s) => (s.by === "name" && s.dir === "asc" ? { by: "name", dir: "desc" } : { by: "name", dir: "asc" }));
  const sortByHazard = (key: string) =>
    setSort((s) => (s.by === "score" && s.hazard === key && s.dir === "asc" ? { by: "score", hazard: key, dir: "desc" } : { by: "score", hazard: key, dir: "asc" }));

  const content = () => {
    if (!data) return null;
    const rows = data.districts;
    const hazards = data.hazards;
    if (rows.length === 0 || hazards.length === 0) {
      return (
        <p className="rounded-lg border border-line bg-card px-4 py-5 text-sm text-ink">
          The server returned no districts to score. Check that the district data loaded on the server, then reload this page.
        </p>
      );
    }

    // The selection lives in the query string; anything missing or unknown falls back to Balasore and methanol.
    const wantDistrict = params.get("district")?.trim() || null;
    const wantHazard = params.get("hazard")?.trim() || null;
    const findRow = (name: string | null) => (name ? rows.find((r) => r.district.toLowerCase() === name.toLowerCase()) : undefined);
    const findHazard = (key: string | null) => (key ? hazards.find((h) => h.key === key.toLowerCase()) : undefined);
    const row = findRow(wantDistrict) ?? findRow(DEFAULT_DISTRICT) ?? rows[0];
    const hazard = findHazard(wantHazard) ?? findHazard(DEFAULT_HAZARD) ?? hazards[0];
    const cell = row.hazards[hazard.key];
    const notes: string[] = [];
    if (wantDistrict && !findRow(wantDistrict)) notes.push(`No district called "${wantDistrict.slice(0, 40)}" was found, so ${row.district} is shown.`);
    if (wantHazard && !findHazard(wantHazard)) notes.push(`No hazard called "${wantHazard.slice(0, 40)}" was found, so ${hazard.label.toLowerCase()} is shown.`);

    const nameState = sort.by === "name" ? (sort.dir === "asc" ? "A to Z" : "Z to A") : null;
    const mapMode = isMapMode(hazard.key) ? hazard.key : null;

    return (
      <>
        {notes.length > 0 && (
          <p className="mb-4 text-sm text-muted" role="status">
            {notes.join(" ")}
          </p>
        )}
        {/* The breakdown column grows to 480 px once the table has its 540 px. */}
        <div className="grid gap-4 xl:grid-cols-[minmax(540px,1fr)_minmax(400px,480px)]">
          <div className="min-w-0 xl:col-start-1 xl:row-start-1">
            <Panel
              title="Readiness by district"
              aside={
                <>
                  <span aria-live="polite">{sortSentence(sort, hazards)}</span>
                  <DataBadge simulated />
                </>
              }
              bodyClassName=""
            >
              <div className="border-b border-line px-4 py-3 text-sm">
                <p className="text-xs text-muted">Out of {rows.length} districts:</p>
                <ul className="mt-1 space-y-0.5 text-ink">
                  {hazards.map((h) => {
                    const c = bandCounts(rows, h.key);
                    return (
                      <li key={h.key}>
                        <span className="font-medium text-ink">{h.label}:</span> <span className="tabular">{c.ready}</span> ready,{" "}
                        <span className="tabular">{c.partly}</span> partly ready, <span className="tabular">{c.not}</span> not ready
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <caption className="sr-only">Readiness score out of 100 and band for each district and hazard. Select a score to open its breakdown.</caption>
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      <th
                        scope="col"
                        aria-sort={nameState ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                        className="sticky left-0 z-[1] bg-card py-2 pl-4 pr-2 align-bottom font-medium"
                      >
                        <SortButton
                          label="District"
                          state={nameState}
                          action={`Sort by district name, ${nameState === "A to Z" ? "Z to A" : "A to Z"}`}
                          onClick={sortByName}
                        />
                      </th>
                      {hazards.map((h) => {
                        const active = sort.by === "score" && sort.hazard === h.key;
                        const state = active ? (sort.dir === "asc" ? "Lowest first" : "Highest first") : null;
                        return (
                          <th
                            key={h.key}
                            scope="col"
                            aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                            className="px-2 py-2 align-bottom font-medium"
                          >
                            <SortButton
                              label={h.label}
                              state={state}
                              action={`Sort by ${h.label.toLowerCase()} score, ${state === "Lowest first" ? "highest first" : "lowest first"}`}
                              onClick={() => sortByHazard(h.key)}
                            />
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map((r) => {
                      const isRow = r.district === row.district;
                      return (
                        <tr key={r.district} className={`border-b border-line last:border-0 ${isRow ? "bg-raised" : ""}`}>
                          <th
                            scope="row"
                            className={`sticky left-0 z-[1] py-1 pl-4 pr-2 text-left ${isRow ? "bg-raised font-medium text-ink" : "bg-card font-medium text-ink"}`}
                          >
                            {r.district}
                          </th>
                          {hazards.map((h) => {
                            const c = r.hazards[h.key];
                            if (!c) {
                              return (
                                <td key={h.key} className="px-2 py-1 text-xs text-muted">
                                  No score
                                </td>
                              );
                            }
                            const selected = isRow && h.key === hazard.key;
                            return (
                              <td key={h.key} className="px-2 py-1">
                                <button
                                  type="button"
                                  onClick={() => select(r.district, h.key, true)}
                                  aria-current={selected ? "true" : undefined}
                                  aria-label={`${r.district}, ${h.label.toLowerCase()}: ${c.score} of 100, ${c.band.toLowerCase()}`}
                                  className={`rounded-md px-2 py-1 ${selected ? "bg-paper shadow-[inset_0_-2px_0_var(--color-ink)]" : "hover:bg-paper"}`}
                                >
                                  <BandTag band={c.band} score={c.score} />
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>

          <div className="min-w-0 space-y-3 [scrollbar-width:thin] xl:sticky xl:top-[72px] xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:max-h-[calc(100vh-var(--chrome,96px)-32px)] xl:self-start xl:overflow-y-auto">
            {mapMode && (
              <div>
                <div className="night rounded-[14px] p-2">
                  <DistrictMap
                    districts={mapDistricts}
                    mode={mapMode}
                    height={240}
                    labels="none"
                    highlight={row.district}
                    onSelectDistrict={(district) => select(district, hazard.key, false)}
                  />
                </div>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>Shaded by {hazard.label.toLowerCase()} band:</span>
                  <BandTag band="Ready" /> <BandTag band="Partly ready" /> <BandTag band="Not ready" />
                  <span>Select a district on the map to open it</span>
                </p>
              </div>
            )}
            <div ref={detailRef} className="scroll-mt-20">
              {cell ? (
                <Panel title={`${row.district}, ${hazard.label.toLowerCase()}`} aside={<DataBadge simulated />}>
                  <ReadinessPanel panel={cell} />
                </Panel>
              ) : (
                <Panel title={`${row.district}, ${hazard.label.toLowerCase()}`}>
                  <p className="text-sm text-ink">The server sent no score for this pair. Pick another cell in the table.</p>
                </Panel>
              )}
            </div>
            <p className="sr-only" aria-live="polite">
              {cell ? `Showing ${row.district}, ${hazard.label.toLowerCase()}: ${cell.score} of 100, ${cell.band.toLowerCase()}.` : ""}
            </p>
          </div>

          <div className="min-w-0 xl:col-start-1 xl:row-start-2">
            <BoardLegend board={data} />
          </div>
        </div>
      </>
    );
  };

  return (
    <div>
      <PageHeader
        title="Readiness board"
        lead="Whether the treatment each hazard needs is within reach of each district today, with every factor behind each score"
      />
      <LoadState loading={board.loading && !data} error={data ? null : board.error && `${board.error.trim().replace(/\.?$/, ".")} Reload the page to try again.`}>
        {content()}
      </LoadState>
    </div>
  );
}
