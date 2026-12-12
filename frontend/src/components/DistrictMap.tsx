// The wall map: Odisha's 30 districts drawn straight from the boundary file, with no
// tile layer behind them. On a dark wall the state is the one lit shape, and a
// district takes its incident's colour while that incident is open.

import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { DistrictSummary, IncidentSummary } from "../lib/types";
import { bandFill, severityColor, severityFill } from "./Badges";

type DistrictProps = { district: string; label_lat: number; label_lon: number };
export type MapMode = "incidents" | "history" | "methanol" | "snakebite" | "outbreak";

const SEVERITY_WORD: Record<string, string> = { critical: "Critical", high: "High", moderate: "Moderate", low: "Low" };
const SHORT_HAZARD: Record<string, string> = {
  methanol: "suspected methanol",
  hostel_outbreak: "hostel outbreak",
  cluster: "community cluster",
  snakebite: "snakebite",
};

const WIDTH = 1000; // drawing units across the state
const PAD = 30;
const LAND = "#2c4474"; // two steps lighter than the brand navy, so the state is the lit shape on the wall
const GAP = "#080c17"; // district borders are cut in the page colour, like joints between tiles
const INK = "#f3f1ea";

/** The history layer: five steps of one blue, lighter for more outbreaks. From the third step up the
 *  fill is light enough to need dark lettering. Every step keeps its lettering above 4.5:1. */
const HISTORY_FILLS = ["#35508a", "#4666a6", "#6c8ec4", "#9db6dc", "#d8e0ef"];

function historyFill(share: number): { fill: string; light: boolean } {
  if (share <= 0) return { fill: LAND, light: false };
  const step = Math.min(HISTORY_FILLS.length - 1, Math.ceil(share * HISTORY_FILLS.length) - 1);
  return { fill: HISTORY_FILLS[step], light: step >= 2 };
}

let boundaryCache: FeatureCollection<Geometry, DistrictProps> | null = null;

function useBoundaries() {
  const [data, setData] = useState(boundaryCache);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (boundaryCache) return;
    let cancelled = false;
    fetch("/api/v1/districts/boundaries")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((json: FeatureCollection<Geometry, DistrictProps>) => {
        boundaryCache = json;
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { data, failed };
}

function ringsOf(feature: Feature<Geometry, DistrictProps>): Position[][] {
  const g = feature.geometry;
  if (g.type === "Polygon") return g.coordinates;
  if (g.type === "MultiPolygon") return g.coordinates.flat();
  return [];
}

/** Project the boundary file once. A plain equal-distance projection is accurate enough across one state. */
function useProjected(boundaries: FeatureCollection<Geometry, DistrictProps> | null) {
  return useMemo(() => {
    if (!boundaries) return null;
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const feature of boundaries.features) {
      for (const ring of ringsOf(feature)) {
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }
    const squeeze = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const scale = WIDTH / ((maxLon - minLon) * squeeze);
    const height = (maxLat - minLat) * scale;
    const project = (lon: number, lat: number): [number, number] => [(lon - minLon) * squeeze * scale, (maxLat - lat) * scale];
    const districts = boundaries.features.map((feature) => {
      const rings = ringsOf(feature);
      const d = rings.map((ring) => "M" + ring.map(([lon, lat]) => project(lon, lat).map((v) => v.toFixed(1)).join(",")).join("L") + "Z").join("");
      const [lx, ly] = project(feature.properties.label_lon, feature.properties.label_lat);
      // The size of the district's bounding box, used to give bigger districts first call on label space.
      const lons = rings.flat().map(([lon]) => lon);
      const lats = rings.flat().map(([, lat]) => lat);
      const size = (Math.max(...lons) - Math.min(...lons)) * (Math.max(...lats) - Math.min(...lats));
      return { name: feature.properties.district, d, lx, ly, size };
    });
    const meridians: { deg: number; x: number }[] = [];
    for (let lon = Math.ceil(minLon); lon <= Math.floor(maxLon); lon++) meridians.push({ deg: lon, x: project(lon, minLat)[0] });
    const parallels: { deg: number; y: number }[] = [];
    for (let lat = Math.ceil(minLat); lat <= Math.floor(maxLat); lat++) parallels.push({ deg: lat, y: project(minLon, lat)[1] });
    return { districts, height, project, meridians, parallels, box: { w: WIDTH + PAD * 2, h: height + PAD * 2 } };
  }, [boundaries]);
}

/** The drawn size of an element, kept current as the page is resized. */
function useSize(): [(node: HTMLDivElement | null) => void, { w: number; h: number }] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, size];
}

type Rect = { x0: number; y0: number; x1: number; y1: number };
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
type Side = "right" | "left" | "above" | "below";

/** The incident ring's radius in drawing units: 11 on a large map, and never under about 8 px on a small one. */
const markerRadius = (pxPerUnit: number) => (pxPerUnit > 0 ? Math.max(11, 8 / pxPerUnit) : 11);

function incidentLabel(incident: IncidentSummary): string {
  return `${incident.severity_label}: ${SHORT_HAZARD[incident.hazard] ?? incident.hazard_label.toLowerCase()}`;
}

export function DistrictMap({
  districts,
  incidents = [],
  mode = "incidents",
  height = 520,
  highlight,
  onSelectDistrict,
  labels = "full",
}: {
  districts: DistrictSummary[];
  incidents?: IncidentSummary[];
  mode?: MapMode;
  height?: number | string;
  highlight?: string | null;
  onSelectDistrict?: (district: string) => void;
  /** "full" prints district names and the layer's number when the map is drawn wide enough; "none" leaves the shapes bare, for small maps. */
  labels?: "full" | "none";
}) {
  const { data: boundaries, failed } = useBoundaries();
  const projected = useProjected(boundaries);
  const navigate = useNavigate();
  const [hover, setHover] = useState<string | null>(null);
  const byName = useMemo(() => new Map(districts.map((d) => [d.district, d])), [districts]);
  const maxHistory = useMemo(() => Math.max(1, ...districts.map((d) => d.history?.outbreaks ?? 0)), [districts]);

  /** What each district is filled with, the number printed on it (data layers only), and whether its lettering must be dark. */
  const cells = useMemo(() => {
    const out = new Map<string, { fill: string; value: string | null; light: boolean }>();
    for (const [name, info] of byName) {
      if (mode === "incidents") {
        out.set(name, { fill: info.open_incidents > 0 ? severityFill(info.worst_severity) : LAND, value: null, light: false });
      } else if (mode === "history") {
        const count = info.history?.outbreaks ?? 0;
        out.set(name, { ...historyFill(count / maxHistory), value: String(count) });
      } else {
        const cell = info.readiness[mode];
        out.set(name, { fill: cell ? bandFill(cell.band) : LAND, value: cell ? String(cell.score) : null, light: false });
      }
    }
    return out;
  }, [byName, mode, maxHistory]);

  const describe = (name: string): string[] => {
    const info = byName.get(name);
    if (!info) return [];
    if (mode === "incidents") {
      return [
        info.open_incidents > 0
          ? `${info.open_incidents} open incident${info.open_incidents === 1 ? "" : "s"}, worst: ${SEVERITY_WORD[info.worst_severity ?? "low"]} (simulated)`
          : "No open incidents",
      ];
    }
    if (mode === "history") {
      const count = info.history?.outbreaks ?? 0;
      return [`${count} outbreak${count === 1 ? "" : "s"} reported, 2024 to 2026 (real)`, `${info.history?.this_month ?? 0} of them began in this calendar month`];
    }
    const cell = info.readiness[mode];
    return cell ? [`Readiness ${cell.score} of 100: ${cell.band} (simulated stock)`] : [];
  };

  const open = useMemo(() => incidents.filter((i) => i.lat !== null && i.lon !== null && i.status === "open"), [incidents]);
  const [wallRef, wall] = useSize();
  const [boxRef, box] = useSize();

  // Lay the lettering out in screen pixels. Each incident label goes on the side of its marker where it
  // covers the fewest district names; then names are printed largest district first, and a name that
  // would run into a label, a marker, a number or another name is left off (hover still gives it).
  const layout = useMemo(() => {
    const placed: { id: string; side: Side; x: number; y: number }[] = [];
    const hiddenNames = new Set<string>();
    const namesAbove = new Set<string>();
    if (!projected || box.w === 0) return { placed, hiddenNames, namesAbove };
    const k = box.w / projected.box.w;
    const markerPx = markerRadius(k) * k;
    const spareX = Math.max(0, (wall.w - box.w) / 2);
    const names = projected.districts.map((d) => {
      const cx = (d.lx + PAD) * k;
      const cy = (d.ly + PAD) * k;
      const halfW = (d.name.length * 6.1 + 4) / 2;
      const value = cells.get(d.name)?.value ?? null;
      const halfN = value === null ? 0 : (value.length * 9 + 4) / 2;
      const across = { x0: cx - halfW, x1: cx + halfW };
      return {
        name: d.name,
        size: d.size,
        // Alone, the name is centred on the label point. With a number, the number takes the point
        // and the name goes under it, or over it when the space underneath is taken.
        nameRect: value === null ? { ...across, y0: cy - 6, y1: cy + 6 } : { ...across, y0: cy + 3, y1: cy + 14 },
        aboveRect: value === null ? null : { ...across, y0: cy - 25, y1: cy - 14 },
        numberRect: value === null ? null : { x0: cx - halfN, x1: cx + halfN, y0: cy - 12, y1: cy + 1 },
      };
    });
    const markers = open.map((i) => {
      const [x, y] = projected.project(i.lon as number, i.lat as number);
      const mx = (x + PAD) * k;
      const my = (y + PAD) * k;
      const r = markerPx + 3;
      return { incident: i, mx, my, rect: { x0: mx - r, x1: mx + r, y0: my - r, y1: my + r } };
    });
    const taken: Rect[] = [];
    for (const marker of markers) {
      const width = incidentLabel(marker.incident).length * 6.5 + 20;
      const gap = markerPx + 6;
      const { mx, my } = marker;
      const options: { side: Side; rect: Rect }[] = [
        { side: "right", rect: { x0: mx + gap, x1: mx + gap + width, y0: my - 13, y1: my + 13 } },
        { side: "left", rect: { x0: mx - gap - width, x1: mx - gap, y0: my - 13, y1: my + 13 } },
        { side: "above", rect: { x0: mx - width / 2, x1: mx + width / 2, y0: my - gap - 26, y1: my - gap } },
        { side: "below", rect: { x0: mx - width / 2, x1: mx + width / 2, y0: my + gap, y1: my + gap + 26 } },
      ];
      let best = options[0];
      let bestCost = Infinity;
      options.forEach((option, order) => {
        const r = option.rect;
        let cost = order * 0.1;
        if (r.x0 < -spareX || r.x1 > box.w + spareX || r.y0 < 0 || r.y1 > box.h) cost += 1000;
        cost += 100 * taken.filter((t) => overlaps(t, r)).length;
        cost += 100 * markers.filter((m) => m !== marker && overlaps(m.rect, r)).length;
        cost += names.filter((n) => overlaps(n.nameRect, r)).length;
        if (cost < bestCost) {
          best = option;
          bestCost = cost;
        }
      });
      taken.push(best.rect);
      placed.push({ id: marker.incident.id, side: best.side, x: mx, y: my });
    }
    for (const marker of markers) taken.push(marker.rect);
    for (const n of names) if (n.numberRect) taken.push(n.numberRect);
    for (const n of [...names].sort((a, b) => b.size - a.size)) {
      // A little air round each name, so two lines of lettering never touch.
      const free = (rect: Rect) => !taken.some((t) => t !== n.numberRect && overlaps(t, { x0: rect.x0 - 3, x1: rect.x1 + 3, y0: rect.y0 - 2, y1: rect.y1 + 2 }));
      if (free(n.nameRect)) taken.push(n.nameRect);
      else if (n.aboveRect && free(n.aboveRect)) {
        taken.push(n.aboveRect);
        namesAbove.add(n.name);
      } else hiddenNames.add(n.name);
    }
    return { placed, hiddenNames, namesAbove };
  }, [projected, open, box.w, box.h, wall.w, cells]);

  const radius = markerRadius(projected && box.w > 0 ? box.w / projected.box.w : 0);
  const hovered = hover && projected ? projected.districts.find((d) => d.name === hover) : null;
  const selected = highlight && projected ? projected.districts.find((d) => d.name === highlight) : null;
  const at = (x: number, y: number) => (projected ? { left: ((x + PAD) / projected.box.w) * 100, top: ((y + PAD) / projected.box.h) * 100 } : { left: 0, top: 0 });

  return (
    <div ref={wallRef} className="wall-map relative flex items-center justify-center [container-type:size]" style={{ height }}>
      {projected ? (
        <div ref={boxRef} className="relative" style={{ width: `min(100cqw, calc(100cqh * ${projected.box.w / projected.box.h}))`, aspectRatio: `${projected.box.w} / ${projected.box.h}` }}>
          <svg viewBox={`${-PAD} ${-PAD} ${projected.box.w} ${projected.box.h}`} className="block h-full w-full" role="group" aria-label="Map of Odisha's 30 districts">
            {/* A degree grid behind the state, as on a wall chart. Shown only on the large map. */}
            {labels === "full" && (
              <g aria-hidden className="hidden @[560px]:block" pointerEvents="none" fontFamily="'Inter Variable', sans-serif" fill="#7b869e">
                {projected.meridians.map((m) => (
                  <g key={`m${m.deg}`}>
                    <line x1={m.x} x2={m.x} y1={-PAD} y2={projected.height + PAD} stroke="rgba(226,232,246,0.07)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    <text x={m.x + 6} y={-PAD + 17} fontSize="18">
                      {m.deg}°E
                    </text>
                  </g>
                ))}
                {projected.parallels.map((p) => (
                  <g key={`p${p.deg}`}>
                    <line x1={-PAD} x2={WIDTH + PAD} y1={p.y} y2={p.y} stroke="rgba(226,232,246,0.07)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                    <text x={-PAD + 2} y={p.y - 7} fontSize="18">
                      {p.deg}°N
                    </text>
                  </g>
                ))}
                <text x={projected.project(86.75, 19.72)[0]} y={projected.project(86.75, 19.72)[1]} fontSize="19" fontStyle="italic" textAnchor="middle">
                  Bay of Bengal
                </text>
              </g>
            )}
            {/* The districts: one lit navy for the land, or the layer's fill. */}
            <g>
              {projected.districts.map((d) => (
                <path
                  key={d.name}
                  className="district"
                  d={d.d}
                  fill={cells.get(d.name)?.fill ?? LAND}
                  stroke={GAP}
                  strokeWidth={1.5}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  tabIndex={onSelectDistrict ? 0 : -1}
                  role={onSelectDistrict ? "button" : undefined}
                  aria-label={`${d.name}. ${describe(d.name).join(". ")}`}
                  onMouseEnter={() => setHover(d.name)}
                  onMouseLeave={() => setHover((h) => (h === d.name ? null : h))}
                  onFocus={() => setHover(d.name)}
                  onBlur={() => setHover((h) => (h === d.name ? null : h))}
                  onClick={() => onSelectDistrict?.(d.name)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectDistrict?.(d.name);
                    }
                  }}
                />
              ))}
            </g>
            {/* Outlines are drawn last, so a neighbour's border never covers them. */}
            <g pointerEvents="none" fill="none" strokeLinejoin="round">
              {mode === "incidents" &&
                projected.districts
                  .filter((d) => (byName.get(d.name)?.open_incidents ?? 0) > 0)
                  .map((d) => (
                    <path key={d.name} d={d.d} stroke={severityColor(byName.get(d.name)?.worst_severity)} strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
                  ))}
              {hovered && <path d={hovered.d} stroke={INK} strokeOpacity={0.75} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
              {selected && <path d={selected.d} stroke={INK} strokeWidth={2.25} vectorEffect="non-scaling-stroke" />}
            </g>
            {/* Open incidents: a core dot, a ring (dashed when simulated) and one slow pulse, because the incident is live. */}
            <g pointerEvents="none">
              {open.map((i) => {
                const [x, y] = projected.project(i.lon as number, i.lat as number);
                const tone = severityColor(i.severity);
                return (
                  <g key={i.id}>
                    <circle className="pulse" cx={x} cy={y} r={radius} fill="none" stroke={tone} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
                    <circle cx={x} cy={y} r={radius} fill={GAP} fillOpacity={0.7} stroke={tone} strokeWidth={2} strokeDasharray={i.is_simulated ? "4 3" : undefined} vectorEffect="non-scaling-stroke" />
                    <circle cx={x} cy={y} r={radius * 0.36} fill={tone} />
                  </g>
                );
              })}
            </g>
          </svg>

          {/* District names and the layer's number, as real text over the drawing, so they keep one size at any map width. */}
          {labels === "full" && box.w > 0 && (
            <div className="pointer-events-none absolute inset-0 hidden @[560px]:block" aria-hidden>
              {projected.districts.map((d) => {
                const cell = cells.get(d.name);
                const value = cell?.value ?? null;
                const hidden = layout.hiddenNames.has(d.name);
                if (hidden && value === null) return null;
                const pos = at(d.lx, d.ly);
                // Each label carries an outline in its own district's tone, so it stays readable where it runs over a border or a neighbour.
                const halo = cell?.light
                  ? "[-webkit-text-stroke:3px_rgb(216_224_239/0.9)] [paint-order:stroke_fill]"
                  : "[-webkit-text-stroke:3px_rgb(8_12_23/0.7)] [paint-order:stroke_fill]";
                const name = <span className={`whitespace-nowrap text-[11px] leading-3 ${cell?.light ? "text-paper" : value !== null ? "text-ink" : "text-navy-100"}`}>{d.name}</span>;
                return (
                  <span key={d.name} className={`absolute -translate-x-1/2 -translate-y-1/2 text-center leading-none ${halo}`} style={{ left: `${pos.left}%`, top: `${pos.top}%` }}>
                    {value === null ? (
                      name
                    ) : (
                      <span className="relative block -translate-y-1.5">
                        <span className={`tabular block font-display text-sm font-medium leading-4 ${cell?.light ? "text-paper" : "text-ink"}`}>{value}</span>
                        {!hidden && (
                          <span className={`absolute left-1/2 block -translate-x-1/2 ${layout.namesAbove.has(d.name) ? "bottom-full" : "top-full"}`}>{name}</span>
                        )}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {/* Incident labels: a dashed outline means simulated, as everywhere else in the app. Left off on a small map, where the feed below names the incidents. */}
          {layout.placed.map((spot) => {
            const incident = open.find((i) => i.id === spot.id);
            if (!incident) return null;
            const gap = radius * (box.w / projected.box.w) + 6;
            const style =
              spot.side === "right"
                ? { left: spot.x + gap, top: spot.y, transform: "translateY(-50%)" }
                : spot.side === "left"
                  ? { right: box.w - spot.x + gap, top: spot.y, transform: "translateY(-50%)" }
                  : spot.side === "above"
                    ? { left: spot.x, top: spot.y - gap, transform: "translate(-50%, -100%)" }
                    : { left: spot.x, top: spot.y + gap, transform: "translateX(-50%)" };
            return (
              <button
                key={incident.id}
                onClick={() => navigate(`/incidents/${incident.id}`)}
                aria-label={`${incidentLabel(incident)}${incident.is_simulated ? ", simulated" : ""}. Open the incident`}
                className={`absolute z-10 hidden whitespace-nowrap rounded border bg-paper px-2 py-1 text-left text-xs leading-4 text-ink hover:border-ink @[560px]:block ${
                  incident.is_simulated ? "border-dashed border-muted" : "border-ink"
                }`}
                style={style}
              >
                <span className="font-medium" style={{ color: severityColor(incident.severity) }}>
                  {incident.severity_label}
                </span>
                {incidentLabel(incident).slice(incident.severity_label.length)}
              </button>
            );
          })}

          {hovered && (
            <div
              className="pointer-events-none absolute z-20 w-max max-w-[240px] -translate-x-1/2 -translate-y-full rounded border border-line-strong bg-paper px-2 py-1 text-xs leading-4 text-muted"
              style={{ left: `${at(hovered.lx, hovered.ly).left}%`, top: `calc(${at(hovered.lx, hovered.ly).top}% - 16px)` }}
              role="status"
            >
              <span className="block font-medium text-ink">{hovered.name}</span>
              {describe(hovered.name).map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">{failed ? "District boundaries could not be loaded. Reload the page to try again" : "Drawing the map…"}</p>
      )}
    </div>
  );
}
