// One small fetch layer. Reads are public; writes send the operator cookie and a
// custom header the server requires on every state-changing request.

import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  status: number;
  problems?: { field: string; message: string }[];
  constructor(status: number, message: string, problems?: { field: string; message: string }[]) {
    super(message);
    this.status = status;
    this.problems = problems;
  }
}

async function parse<T>(response: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) {
    const detail =
      body && typeof body === "object" && "detail" in body && typeof (body as { detail: unknown }).detail === "string"
        ? (body as { detail: string }).detail
        : response.status === 429
          ? "Too many requests. Try again shortly."
          : `The server answered ${response.status}.`;
    const problems = body && typeof body === "object" && "problems" in body ? (body as { problems: { field: string; message: string }[] }).problems : undefined;
    throw new ApiError(response.status, detail, problems);
  }
  return body as T;
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/v1${path}`, { credentials: "same-origin", signal });
  return parse<T>(response);
}

export async function apiPost<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Sanket-Request": "1", ...headers },
    body: JSON.stringify(body ?? {}),
  });
  return parse<T>(response);
}

export type FetchState<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
  setData: (value: T) => void;
};

/** Load a GET endpoint, optionally refreshing on an interval. Keeps the last good data on a failed refresh. */
export function useApi<T>(path: string | null, refreshMs?: number): FetchState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(path !== null);
  const [tick, setTick] = useState(0);
  const pathRef = useRef(path);

  useEffect(() => {
    if (pathRef.current !== path) {
      pathRef.current = path;
      setData(null);
    }
    if (path === null) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const load = (quiet: boolean) => {
      if (!quiet) setLoading(true);
      apiGet<T>(path, controller.signal)
        .then((value) => {
          if (cancelled) return;
          setData(value);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
          setError(err instanceof Error ? err.message : "Could not reach the server.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    load(false);
    const timer = refreshMs ? window.setInterval(() => load(true), refreshMs) : undefined;
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) window.clearInterval(timer);
    };
  }, [path, refreshMs, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload, setData };
}
