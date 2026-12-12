import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type { LatLngTuple, Layer, PathOptions } from "leaflet";
import { useEffect, useMemo, useState } from "react";
import { AttributionControl, CircleMarker, GeoJSON, MapContainer, Polygon, TileLayer, Tooltip } from "react-leaflet";
import { useNavigate } from "react-router-dom";
import type { DistrictSummary, IncidentSummary } from "../lib/types";
import { bandColor, severityColor } from "./Badges";

type DistrictProps = { district: string; label_lat: number; label_lon: number };
export type MapMode = "incidents" | "history" | "methanol" | "snakebite" | "outbreak";

const ODISHA_BOUNDS: [[number, number], [number, number]] = [
  [17.75, 81.3],
  [22.65, 87.6],
];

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

const SHORT_HAZARD: Record<string, string> = {
  methanol: "suspected methanol",
  hostel_outbreak: "hostel outbreak",
  cluster: "community cluster",
  snakebite: "snakebite",
};

const SEVERITY_WORD: Record<string, string> = { critical: "Critical", high: "High", moderate: "Moderate", low: "Low" };

/** A sheet of paper over everything outside Odisha, with one hole per district, so the state is the lit part of the map. */
function outsideMask(boundaries: FeatureCollection<Geometry, DistrictProps>): LatLngTuple[][] {
  const ring = (positions: Position[]): LatLngTuple[] => positions.map(([lon, lat]) => [lat, lon]);
  const holes: LatLngTuple[][] = [];
  for (const feature of boundaries.features) {
    const geometry = feature.geometry;
    if (geometry.type === "Polygon") holes.push(ring(geometry.coordinates[0]));
    else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach((polygon) => holes.push(ring(polygon[0])));
  }
  const sheet: LatLngTuple[] = [
    [4, 64],
    [4, 104],
    [36, 104],
    [36, 64],
  ];
  return [sheet, ...holes];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function DistrictMap({
  districts,
  incidents = [],
  mode = "incidents",
  height = 520,
  highlight,
  onSelectDistrict,
}: {
  districts: DistrictSummary[];
  incidents?: IncidentSummary[];
  mode?: MapMode;
  height?: number | string;
  highlight?: string | null;
  onSelectDistrict?: (district: string) => void;
}) {
  const { data: boundaries, failed } = useBoundaries();
  const navigate = useNavigate();
  const byName = useMemo(() => new Map(districts.map((d) => [d.district, d])), [districts]);
  const maxHistory = useMemo(() => Math.max(1, ...districts.map((d) => d.history?.outbreaks ?? 0)), [districts]);
  const mask = useMemo(() => (boundaries ? outsideMask(boundaries) : null), [boundaries]);

  const styleFor = (feature?: Feature<Geometry, DistrictProps>): PathOptions => {
    const info = feature ? byName.get(feature.properties.district) : undefined;
    const selected = feature && highlight === feature.properties.district;
    let fill = "#ffffff";
    let fillOpacity = 0.18;
    if (mode === "incidents") {
      if (info && info.open_incidents > 0) {
        fill = severityColor(info.worst_severity);
        fillOpacity = 0.42;
      }
    } else if (mode === "history") {
      const count = info?.history?.outbreaks ?? 0;
      fill = "#14213d";
      fillOpacity = count === 0 ? 0.04 : 0.12 + 0.6 * (count / maxHistory);
    } else if (info?.readiness[mode]) {
      fill = bandColor(info.readiness[mode].band);
      fillOpacity = 0.38;
    }
    return { color: selected ? "#14213d" : "#4a5d87", weight: selected ? 2.4 : 0.9, fillColor: fill, fillOpacity };
  };

  const onEach = (feature: Feature<Geometry, DistrictProps>, layer: Layer) => {
    const name = feature.properties.district;
    const info = byName.get(name);
    const lines = [`<strong>${escapeHtml(name)}</strong>`];
    if (info) {
      if (mode === "incidents") {
        lines.push(
          info.open_incidents > 0
            ? `${info.open_incidents} open incident${info.open_incidents === 1 ? "" : "s"}, worst: ${SEVERITY_WORD[info.worst_severity ?? "low"]} (simulated)`
            : "No open incidents",
        );
      } else if (mode === "history") {
        const count = info.history?.outbreaks ?? 0;
        lines.push(`${count} outbreak${count === 1 ? "" : "s"} reported, 2024 to 2026 (real)`);
        if (info.history) lines.push(`${info.history.this_month} of them began in this calendar month`);
      } else {
        const cell = info.readiness[mode];
        if (cell) lines.push(`Readiness ${cell.score} of 100: ${escapeHtml(cell.band)} (simulated stock)`);
      }
    }
    layer.bindTooltip(lines.join("<br>"), { sticky: true, className: "district-tip", direction: "top" });
    if (onSelectDistrict) layer.on("click", () => onSelectDistrict(name));
  };

  // Remount the layer when the data behind the tooltips changes.
  const layerKey = `${mode}:${highlight ?? ""}:${districts.map((d) => `${d.open_incidents}${d.worst_severity ?? ""}${d.readiness[mode]?.score ?? ""}${d.history?.outbreaks ?? ""}`).join(",")}`;

  return (
    <div className="relative overflow-hidden rounded-lg border border-line" style={{ height }}>
      <MapContainer
        bounds={ODISHA_BOUNDS}
        boundsOptions={{ padding: [8, 8] }}
        zoomSnap={0.25}
        scrollWheelZoom={false}
        className="h-full w-full"
        minZoom={5.5}
        maxZoom={12}
        attributionControl={false}
      >
        <AttributionControl prefix={false} position="bottomright" />
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='Map &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors. Districts: <a href="https://github.com/datameet/maps/tree/master/Districts" target="_blank" rel="noopener noreferrer">DataMeet</a>, CC BY 2.5 IN'
          opacity={0.7}
        />
        {mask && <Polygon positions={mask} pathOptions={{ stroke: false, fillColor: "#fbfaf6", fillOpacity: 0.72, interactive: false }} />}
        {boundaries && <GeoJSON key={layerKey} data={boundaries} style={styleFor as never} onEachFeature={onEach as never} />}
        {incidents
          .filter((i) => i.lat !== null && i.lon !== null && i.status === "open")
          .map((i) => (
            <CircleMarker
              key={i.id}
              center={[i.lat as number, i.lon as number]}
              radius={i.severity === "critical" ? 11 : 9}
              pathOptions={{
                color: severityColor(i.severity),
                weight: 2.5,
                dashArray: i.is_simulated ? "4 3" : undefined,
                fillColor: "#ffffff",
                fillOpacity: 0.92,
              }}
              eventHandlers={{ click: () => navigate(`/incidents/${i.id}`) }}
            >
              {/* Labels open towards the middle of the state so they are never cut off at the map's edge. */}
              <Tooltip direction={(i.lon as number) > 85.2 ? "left" : "right"} offset={[(i.lon as number) > 85.2 ? -10 : 10, 0]} permanent className="district-tip">
                <strong>{i.severity_label}</strong>: {SHORT_HAZARD[i.hazard] ?? i.hazard_label}
                {i.is_simulated ? " (simulated)" : ""}
              </Tooltip>
            </CircleMarker>
          ))}
      </MapContainer>
      {failed && (
        <div className="absolute inset-x-0 bottom-0 z-[500] bg-critical-soft px-3 py-2 text-xs text-critical">
          District boundaries could not be loaded.
        </div>
      )}
    </div>
  );
}
