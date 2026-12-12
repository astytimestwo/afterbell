import { CircleAlert, Info, OctagonAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import type { Severity } from "../lib/types";

/** Real data gets a solid outline, simulated data a dashed one. The word is always shown. */
export function DataBadge({ simulated, className = "" }: { simulated: boolean; className?: string }) {
  return simulated ? (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border border-dashed border-accent-ink px-1.5 py-px text-[11px] font-semibold leading-4 text-accent-ink ${className}`}
      title="Simulated: invented for the prototype, not a fact"
    >
      <span className="h-1.5 w-1.5 rounded-full border border-accent-ink" aria-hidden />
      Simulated
    </span>
  ) : (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] border border-navy px-1.5 py-px text-[11px] font-semibold leading-4 text-navy ${className}`}
      title="Real: taken from a published source"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-navy" aria-hidden />
      Real
    </span>
  );
}

const SEVERITY: Record<Severity, { label: string; text: string; bg: string; icon: ReactNode }> = {
  critical: { label: "Critical", text: "text-critical", bg: "bg-critical-soft", icon: <OctagonAlert size={14} aria-hidden /> },
  high: { label: "High", text: "text-high", bg: "bg-high-soft", icon: <TriangleAlert size={14} aria-hidden /> },
  moderate: { label: "Moderate", text: "text-moderate", bg: "bg-moderate-soft", icon: <CircleAlert size={14} aria-hidden /> },
  low: { label: "Low", text: "text-low", bg: "bg-low-soft", icon: <Info size={14} aria-hidden /> },
};

/** Severity is never colour alone: an icon shape and the word go with it. */
export function SeverityTag({ severity, className = "" }: { severity: Severity; className?: string }) {
  const s = SEVERITY[severity] ?? SEVERITY.low;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] px-1.5 py-0.5 text-xs font-semibold ${s.text} ${s.bg} ${className}`}>
      {s.icon}
      {s.label}
    </span>
  );
}

export function severityColor(severity: Severity | null | undefined): string {
  switch (severity) {
    case "critical":
      return "#b42318";
    case "high":
      return "#b54708";
    case "moderate":
      return "#7a5f00";
    case "low":
      return "#475467";
    default:
      return "#4a5d87";
  }
}

const BAND: Record<string, { text: string; bg: string }> = {
  Ready: { text: "text-ok", bg: "bg-ok-soft" },
  "Partly ready": { text: "text-moderate", bg: "bg-moderate-soft" },
  "Not ready": { text: "text-critical", bg: "bg-critical-soft" },
};

export function BandTag({ band, score }: { band: string; score?: number }) {
  const b = BAND[band] ?? BAND["Partly ready"];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-1.5 py-0.5 text-xs font-semibold ${b.text} ${b.bg}`}>
      {score !== undefined && <span className="tabular">{score}</span>}
      {band}
    </span>
  );
}

export function bandColor(band: string | undefined): string {
  if (band === "Ready") return "#1f6f4a";
  if (band === "Partly ready") return "#a58300";
  return "#b42318";
}

/** A small chip that says which mode a part of the system is running in. */
export function ModeChip({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "live" | "warn" }) {
  const tones = {
    plain: "border-line-strong text-muted",
    live: "border-ok text-ok",
    warn: "border-high text-high",
  };
  return <span className={`inline-flex items-center rounded-[3px] border px-1.5 py-px text-[11px] font-medium leading-4 ${tones[tone]}`}>{children}</span>;
}

export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="link" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}
