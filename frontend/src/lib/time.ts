// Times arrive as UTC (`...Z`) and are always shown in IST.

const IST = "Asia/Kolkata";

const dateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dateOnly = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
const timeOnly = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const weekday = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" });

const wallClock = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST,
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** The running wall clock: "Sat 12 Dec, 23:41:07 IST". Takes milliseconds, so it can follow the server's clock. */
export function formatIstClock(ms: number): string {
  return `${wallClock.format(new Date(ms)).replace(/,/g, "").replace(/ (\d\d:)/, ", $1")} IST`;
}

export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "";
  return `${dateTime.format(new Date(iso))} IST`;
}

export function formatIstDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return dateOnly.format(new Date(iso));
}

export function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return timeOnly.format(new Date(iso));
}

export function formatIstDay(iso: string | null | undefined): string {
  if (!iso) return "";
  return weekday.format(new Date(iso));
}

/** "4 min", "2 h 05 min", "3 d 4 h" */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "";
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  if (hours < 48) return `${hours} h ${String(rest).padStart(2, "0")} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

/** Split seconds for the running clock: days, hh, mm, ss. */
export function clockParts(totalSeconds: number): { days: number; hh: string; mm: string; ss: string } {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const pad = (n: number) => String(n).padStart(2, "0");
  return { days, hh: pad(Math.floor((s % 86400) / 3600)), mm: pad(Math.floor((s % 3600) / 60)), ss: pad(s % 60) };
}

export function relativeDue(dueIso: string, nowMs: number): string {
  const diff = Math.round((new Date(dueIso).getTime() - nowMs) / 60000);
  if (diff >= 0) return `due in ${formatMinutes(diff)}`;
  return `overdue by ${formatMinutes(-diff)}`;
}
