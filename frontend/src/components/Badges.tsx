import { CircleAlert, Info, OctagonAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { Severity } from "../lib/types";

/** Real data gets a solid outline and a filled dot, simulated data a dashed outline and a hollow dot.
 *  Outlines mean provenance and nothing else in this interface. The word is always shown. */
export function DataBadge({ simulated, className = "" }: { simulated: boolean; className?: string }) {
  return simulated ? (
    <span className={`chip whitespace-nowrap border-dashed border-muted text-muted ${className}`} title="Simulated: invented for the prototype, not a fact">
      <span className="h-1.5 w-1.5 rounded-full border border-current" aria-hidden />
      Simulated
    </span>
  ) : (
    <span className={`chip whitespace-nowrap border-muted text-ink ${className}`} title="Real: taken from a published source">
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      Real
    </span>
  );
}

const SEVERITY: Record<Severity, { label: string; tone: string; icon: ReactNode }> = {
  critical: { label: "Critical", tone: "text-critical bg-critical-soft", icon: <OctagonAlert size={16} aria-hidden /> },
  high: { label: "High", tone: "text-high bg-high-soft", icon: <TriangleAlert size={16} aria-hidden /> },
  moderate: { label: "Moderate", tone: "text-moderate bg-moderate-soft", icon: <CircleAlert size={16} aria-hidden /> },
  low: { label: "Low", tone: "text-low bg-low-soft", icon: <Info size={16} aria-hidden /> },
};

/** Severity is never colour alone: an icon shape and the word go with it. */
export function SeverityTag({ severity, className = "" }: { severity: Severity; className?: string }) {
  const s = SEVERITY[severity] ?? SEVERITY.low;
  return (
    <span className={`chip whitespace-nowrap pl-1 ${s.tone} ${className}`}>
      {s.icon}
      {s.label}
    </span>
  );
}

export function severityColor(severity: Severity | null | undefined): string {
  switch (severity) {
    case "critical":
      return "#ff7468";
    case "high":
      return "#ffb259";
    case "moderate":
      return "#e6d46a";
    case "low":
      return "#9fb0d0";
    default:
      return "#8794b0";
  }
}

/** The fill for a district on the map. Darker than the text tone, so light lettering stays readable on it. */
export function severityFill(severity: Severity | null | undefined): string {
  switch (severity) {
    case "critical":
      return "#a13e3a";
    case "high":
      return "#8f5c20";
    case "moderate":
      return "#7d6a26";
    default:
      return "#47597f";
  }
}

const BAND: Record<string, { text: string; fill: "full" | "half" | "none" }> = {
  Ready: { text: "text-ok", fill: "full" },
  "Partly ready": { text: "text-moderate", fill: "half" },
  "Not ready": { text: "text-critical", fill: "none" },
};

/** A gauge dot: full for ready, half for partly ready, empty for not ready, so the band reads without colour too. */
function BandDot({ fill }: { fill: "full" | "half" | "none" }) {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" className="shrink-0" aria-hidden>
      <circle cx="5" cy="5" r="4.25" fill={fill === "full" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" />
      {fill === "half" && <path d="M5 0.75a4.25 4.25 0 0 0 0 8.5z" fill="currentColor" />}
    </svg>
  );
}

/** A readiness band: the score in ink, then a gauge dot and the band word in the band's colour. No fill, so a full board stays readable. */
export function BandTag({ band, score }: { band: string; score?: number }) {
  const b = BAND[band] ?? BAND["Partly ready"];
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-xs font-medium leading-4">
      {score !== undefined && <span className="tabular min-w-[2ch] text-right text-sm text-ink">{score}</span>}
      <span className={`inline-flex items-center gap-1 ${b.text}`}>
        <BandDot fill={b.fill} />
        {band}
      </span>
    </span>
  );
}

/** The map fill for a readiness band, dark enough for light lettering. */
export function bandFill(band: string | undefined): string {
  if (band === "Ready") return "#2c6e58";
  if (band === "Partly ready") return "#7d6a26";
  return "#8c3f3d";
}

/** A small chip that says which mode a part of the system is running in. Filled, never outlined, so it cannot be read as a Real or Simulated badge. */
export function ModeChip({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "live" | "warn" }) {
  const tones = {
    plain: "bg-raised text-muted",
    live: "bg-ok-soft text-ok",
    warn: "bg-high-soft text-high",
  };
  return <span className={`chip ${tones[tone]}`}>{children}</span>;
}

export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
