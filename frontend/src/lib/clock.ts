// A clock that follows the server's time, so elapsed times do not depend on the
// viewer's own clock being right.

import { useEffect, useState } from "react";

let offsetMs = 0;

export function syncServerTime(serverIso: string | undefined | null): void {
  if (!serverIso) return;
  const server = new Date(serverIso).getTime();
  if (!Number.isNaN(server)) offsetMs = server - Date.now();
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** Re-renders on an interval and returns the current server time in milliseconds. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
