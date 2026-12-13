import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BandTag, DataBadge } from "../components/Badges";
import { DistrictMap, type MapMode } from "../components/DistrictMap";
import { LoadState, PageHeader, Panel, Section } from "../components/Panel";
import { ReadinessPanel } from "../components/ReadinessPanel";
import { useApi } from "../lib/api";
import type { DistrictSummary, ReadinessBoard, ReadinessBoardRow } from "../lib/types";

type Hazard = ReadinessBoard["hazards"][number];
type Sort = { by: "name"; dir: "asc" | "desc" } | { by: "score"; hazard: string; dir: "asc" | "desc" };
type Counts = { ready: number; partly: number; not: number };

const DEFAULT_DISTRICT = "Balasore";
const DEFAULT_HAZARD = "methanol";
const MAP_MODES: readonly string[] = ["methanol", "snakebite", "outbreak"];
// Tailwind's xl breakpoint: from here the breakdown sits beside the table, below it underneath.
const SIDE_BY_SIDE = "(min-width: 80rem)";

// The three bands in board order, each with its word, its gauge dot and its colour, so a count never rests on colour alone.
const BANDS: { key: keyof Counts; word: string; fill: "full" | "half" | "none"; text: string; bar: string }[] = [
  { key: "ready", word: "ready", fill: "full", text: "text-ok", bar: "bg-ok" },
  { key: "partly", word: "partly ready", fill: "half", text: "text-moderate", bar: "bg-moderate" },
  { key: "not", word: "not ready", fill: "none", text: "text-critical", bar: "bg-critical" },
];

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

function bandCounts(rows: ReadinessBoardRow[], hazard: string): Counts {
  const counts = { ready: 0, partly: 0, not: 0 };
  for (const row of rows) {
    const band = row.hazards[hazard]?.band;
    if (band === "Ready") counts.ready += 1;
    else if (band === "Partly ready") counts.partly += 1;
    else if (band === "Not ready") counts.not += 1;
  }
  return counts;
}

/** The same gauge dot as the band tags: full, half or empty. */
function GaugeDot({ fill, className }: { fill: "full" | "half" | "none"; className: string }) {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" className={`shrink-0 ${className}`} aria-hidden>
      <circle cx="5" cy="5" r="4.25" fill={fill === "full" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" />
      {fill === "half" && <path d="M5 0.75a4.25 4.25 0 0 0 0 8.5z" fill="currentColor" />}
    </svg>
  );
}

/** One sheet across the top: for each hazard, how many districts fall in each band. A block sorts the table by that hazard, lowest first. */
function SummaryStrip({ rows, hazards, sort, onSort }: { rows: ReadinessBoardRow[]; hazards: Hazard[]; sort: Sort; onSort: (hazard: string) => void }) {
  return (
    <Panel>
      <p className="-mt-1 mb-4 flex flex-wrap items-center gap-2 text-[13px] leading-5 text-muted">
        Out of {rows.length} districts
        <DataBadge simulated />
      </p>
      <div className="grid gap-6 md:grid-cols-3">
        {hazards.map((h) => {
          const counts = bandCounts(rows, h.key);
          const active = sort.by === "score" && sort.hazard === h.key && sort.dir === "asc";
          return (
            <button
              key={h.key}
              type="button"
              aria-pressed={active}
              onClick={() => onSort(h.key)}
              className="-m-3 rounded-[10px] p-3 text-left transition-colors hover:bg-paper aria-pressed:bg-raised"
            >
              <span className="block text-[15px] font-semibold leading-5 text-ink">{h.label}</span>
              <span className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {BANDS.map((b) =>
                  counts[b.key] > 0 ? <span key={b.key} className={`h-full ${b.bar}`} style={{ flexGrow: counts[b.key], flexBasis: 0 }} /> : null,
                )}
              </span>
              <span className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] leading-5 text-muted">
                {BANDS.map((b, index) => (
                  <span key={b.key} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <GaugeDot fill={b.fill} className={b.text} />
                    <span>
                      <span className="tabular font-semibold text-ink">{counts[b.key]}</span> {b.word}
                      {index < BANDS.length - 1 ? "," : ""}
                    </span>
                  </span>
                ))}
              </span>
              <span className="sr-only">. Sort the table by this score, lowest first.</span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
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
      <span className={`underline decoration-dotted underline-offset-[3px] ${state ? "font-semibold decoration-navy-500" : "decoration-line-strong"}`}>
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
    <Section title="How to read this board">
      <div className="grid gap-x-10 gap-y-4 text-[14px] leading-[21px] md:grid-cols-2">
        <div className="space-y-3">
          {/* Cut-offs follow band() in backend/app/services/readiness.py. */}
          <ul className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Bands, by score out of 100">
            <li className="inline-flex items-center gap-2">
              <BandTag band="Ready" /> <span className="text-ink">70 or more</span>
            </li>
            <li className="inline-flex items-center gap-2">
              <BandTag band="Partly ready" /> <span className="text-ink">40 to 69</span>
            </li>
            <li className="inline-flex items-center gap-2">
              <BandTag band="Not ready" /> <span className="text-ink">under 40</span>
            </li>
          </ul>
          <p className="text-ink">{board.note}</p>
          <p className="text-muted">
            Each score adds four factors: the key treatment within {board.reach_km} km, the distance to the nearest site that has it, support capacity
            within {board.reach_km} km, and seasonal risk this month. Open a score to see the points for each.
          </p>
        </div>
        <ul className="space-y-3" aria-label="What is real and what is simulated">
          <li className="text-ink">
            <DataBadge simulated className="mr-2" />
            Every stock figure, and every score and band built from them.
          </li>
          <li className="text-ink">
            <DataBadge simulated={false} className="mr-2" />
            Hospital names and locations (OpenStreetMap), district boundaries, the outbreak reports behind the seasonal factor for outbreak illness,
            and the Simulia fact.
          </li>
          <li className="text-muted">The seasonal weighting for snakebite is an assumption, and its breakdown says so.</li>
        </ul>
      </div>
    </Section>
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
  // A block in the strip sorts by its hazard, lowest first; pressed again, it puts the table back in name order.
  const sortLowestFirst = (key: string) =>
    setSort((s) => (s.by === "score" && s.hazard === key && s.dir === "asc" ? { by: "name", dir: "asc" } : { by: "score", hazard: key, dir: "asc" }));

  const content = () => {
    if (!data) return null;
    const rows = data.districts;
    const hazards = data.hazards;
    if (rows.length === 0 || hazards.length === 0) {
      return (
        <p className="rounded-[14px] border border-line bg-card px-5 py-5 text-sm text-ink">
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
    // The header row sticks under the bar while the page scrolls. It can only do that where the table fits without
    // scrolling sideways (from 768 px): inside a box that scrolls, a top offset would push the row down over the first
    // districts. Below 768 px the table scrolls in its own box and only the district column sticks.
    const head = "bg-card shadow-[inset_0_-1px_0_var(--color-line)] md:top-16";

    return (
      <>
        {notes.length > 0 && (
          <p className="mb-4 text-sm text-muted" role="status">
            {notes.join(" ")}
          </p>
        )}
        <SummaryStrip rows={rows} hazards={hazards} sort={sort} onSort={sortLowestFirst} />

        {/* The breakdown column grows to 480 px once the table has its 540 px. */}
        <div className="mt-8 grid gap-x-8 gap-y-10 xl:grid-cols-[minmax(540px,1fr)_minmax(400px,480px)]">
          <div className="min-w-0 xl:col-start-1 xl:row-start-1">
            <Panel title="Readiness by district" aside={<DataBadge simulated />} bodyClassName="pb-2">
              <p className="sr-only" aria-live="polite">
                {sortSentence(sort, hazards)}
              </p>
              <div className="overflow-x-auto md:overflow-visible">
                <table className="w-full min-w-[520px] text-left text-sm">
                  <caption className="sr-only">Readiness score out of 100 and band for each district and hazard. Select a score to open its breakdown.</caption>
                  <thead>
                    <tr className="text-[13px] text-muted">
                      <th
                        scope="col"
                        aria-sort={nameState ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                        className={`${head} sticky left-0 z-[3] py-2.5 pl-5 pr-2 align-bottom font-medium`}
                      >
                        <SortButton
                          label="District"
                          state={nameState}
                          action={`Sort by district name, ${nameState === "A to Z" ? "Z to A" : "A to Z"}`}
                          onClick={sortByName}
                        />
                      </th>
                      {hazards.map((h, index) => {
                        const active = sort.by === "score" && sort.hazard === h.key;
                        const state = active ? (sort.dir === "asc" ? "Lowest first" : "Highest first") : null;
                        return (
                          <th
                            key={h.key}
                            scope="col"
                            aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                            className={`${head} py-2.5 pl-3 align-bottom font-medium md:sticky md:z-[2] ${index === hazards.length - 1 ? "pr-5" : "pr-2"}`}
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
                          <th scope="row" className={`sticky left-0 z-[1] py-1 pl-5 pr-2 text-left font-medium text-ink ${isRow ? "bg-raised" : "bg-card"}`}>
                            {r.district}
                          </th>
                          {hazards.map((h, index) => {
                            const c = r.hazards[h.key];
                            const pad = `py-1 pl-1 ${index === hazards.length - 1 ? "pr-4" : "pr-1"}`;
                            if (!c) {
                              return (
                                <td key={h.key} className={`${pad} text-xs text-muted`}>
                                  <span className="px-2">No score</span>
                                </td>
                              );
                            }
                            const selected = isRow && h.key === hazard.key;
                            return (
                              <td key={h.key} className={pad}>
                                <button
                                  type="button"
                                  onClick={() => select(r.district, h.key, true)}
                                  aria-current={selected ? "true" : undefined}
                                  aria-label={`${r.district}, ${h.label.toLowerCase()}: ${c.score} of 100, ${c.band.toLowerCase()}`}
                                  className={`rounded-[8px] px-2 py-1.5 transition-colors ${
                                    selected ? "bg-card ring-2 ring-ink" : isRow ? "hover:bg-card" : "hover:bg-raised"
                                  }`}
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

          <div className="min-w-0 space-y-4 [scrollbar-width:thin] xl:sticky xl:top-[72px] xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:max-h-[calc(100vh-var(--chrome,96px)-32px)] xl:self-start xl:overflow-y-auto">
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
                <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[13px] leading-5 text-faint">
                  <span>Shaded by {hazard.label.toLowerCase()} band</span>
                  <BandTag band="Ready" /> <BandTag band="Partly ready" /> <BandTag band="Not ready" />
                  <span>Select a district to open it</span>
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
      <PageHeader title="Readiness board" lead="Whether the treatment each hazard needs is within reach of each district today." />
      <LoadState loading={board.loading && !data} error={data ? null : board.error && `${board.error.trim().replace(/\.?$/, ".")} Reload the page to try again.`}>
        {content()}
      </LoadState>
    </div>
  );
}
