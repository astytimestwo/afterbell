import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { ApiError, useApi } from "../lib/api";
import { syncServerTime, useNow } from "../lib/clock";
import { useSession } from "../lib/session";
import { formatIst, formatIstClock, formatIstTime } from "../lib/time";
import type { Meta } from "../lib/types";

const NAV = [
  { to: "/", label: "Command view", end: true },
  { to: "/replay", label: "Simulia replay" },
  { to: "/readiness", label: "Readiness" },
  { to: "/history", label: "History" },
  { to: "/report", label: "Report intake" },
  { to: "/audit", label: "Audit" },
  { to: "/about", label: "About the data" },
];

function Wordmark() {
  return (
    <NavLink to="/" className="flex shrink-0 items-center gap-2 no-underline" aria-label="Sanket, home">
      {/* The mark: a signal going out from one point, as in the favicon. */}
      <svg viewBox="0 0 32 32" width="28" height="28" className="shrink-0" aria-hidden>
        <circle cx="16" cy="16" r="3.2" fill="#e8833a" />
        <path d="M9.2 9.2a9.6 9.6 0 0 0 0 13.6M22.8 9.2a9.6 9.6 0 0 1 0 13.6" fill="none" stroke="#f3f1ea" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <span className="font-display text-lg font-medium leading-none text-ink">Sanket</span>
      <span className="text-sm leading-none text-faint" lang="or">
        ସଙ୍କେତ
      </span>
    </NavLink>
  );
}

/** Which mode each part of the system is running in. Every external service has a local fallback, and this says which one is live. */
function modeRows(meta: Meta | null): [string, string][] {
  if (!meta) return [];
  const feed = meta.modes.official_feed;
  const feedText =
    feed.state === "live"
      ? `Live, fetched ${formatIstTime(feed.fetched_at)}`
      : feed.state === "cached"
        ? `Cached, ${formatIst(feed.last_ok_at ?? feed.fetched_at)}`
        : "Not fetched yet";
  return [
    ["Report reader", meta.modes.extraction.label],
    ["Cause model", meta.modes.cause_model.label],
    ["Official feed", feedText],
    ["Voice", meta.modes.voice.label],
  ];
}

function WallClock() {
  const now = useNow(1000);
  return <span className="tabular whitespace-nowrap text-ink">{formatIstClock(now)}</span>;
}

function OperatorBox({ inline = false }: { inline?: boolean }) {
  const { operator, loginAvailable, ready, login, logout } = useSession();
  const [open, setOpen] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // The sign-in form drops down from the bar; a click elsewhere or Escape puts it away.
  useEffect(() => {
    if (!open || inline) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, inline]);

  if (!ready) return null;
  if (operator) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="whitespace-nowrap font-medium text-ink">Signed in as operator</span>
        <button className="whitespace-nowrap text-muted underline underline-offset-2 hover:text-ink" onClick={() => void logout()}>
          Sign out
        </button>
      </div>
    );
  }
  if (!loginAvailable) {
    return <p className="max-w-[260px] text-xs leading-4 text-muted">Operator sign-in is not set up on this server. Everything can still be read.</p>;
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(passcode);
      setPasscode("");
      setOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  };
  const form = (
    <form onSubmit={submit} className="space-y-2 text-sm">
      <label className="block text-muted" htmlFor={inline ? "passcode-menu" : "passcode"}>
        Operator passcode
      </label>
      <input
        id={inline ? "passcode-menu" : "passcode"}
        type="password"
        autoComplete="current-password"
        className="field !py-1 !text-sm"
        value={passcode}
        onChange={(e) => setPasscode(e.target.value)}
        autoFocus
      />
      {error && (
        <p className="text-xs text-critical" role="alert">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button className="btn btn-primary !py-1" disabled={busy || !passcode}>
          Sign in
        </button>
        <button type="button" className="text-muted underline underline-offset-2 hover:text-ink" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <p className="text-xs leading-4 text-faint">Reading needs no sign-in. Signing in unlocks reports, tasks and alert drafts.</p>
    </form>
  );
  return (
    <div className="relative" ref={box}>
      {!(inline && open) && (
        <button className="btn btn-quiet whitespace-nowrap !py-1" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Operator sign-in
        </button>
      )}
      {open && (inline ? form : <div className="absolute right-0 top-full z-10 mt-2 w-72 rounded-lg border border-line-strong bg-raised p-4 shadow-[0_16px_40px_rgba(0,0,0,0.6)]">{form}</div>)}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const meta = useApi<Meta>("/meta", 60000);
  if (meta.data) syncServerTime(meta.data.now);
  const [menuOpen, setMenuOpen] = useState(false);
  const modes = modeRows(meta.data);

  return (
    <div className="flex min-h-screen flex-col">
      <div className="sticky top-0 z-[1100] bg-paper">
        {/* Shown on every page: this is a prototype and must never pass for an official system.
            A band in the brand navy, not in orange: orange is kept for the one action that needs taking. */}
        <div className="bg-raised px-4 py-1 text-center text-sm leading-5 text-ink shadow-[inset_0_-1px_0_var(--color-line-strong)]" role="note">
          <span className="font-medium">Prototype, not an official alert system.</span> Reports, stock and incidents here are simulated.
        </div>

        <header className="border-b border-line">
          <div className="mx-auto flex h-14 max-w-[1680px] items-center gap-6 px-4 sm:px-6">
            <Wordmark />
            <nav aria-label="Screens" className="hidden h-full min-w-0 flex-1 min-[1120px]:block">
              <ul className="flex h-full items-stretch">
                {NAV.map(({ to, label, end }) => (
                  <li key={to} className="flex">
                    <NavLink
                      to={to}
                      end={end}
                      className={({ isActive }) =>
                        `flex items-center whitespace-nowrap px-3 text-sm no-underline transition-colors ${
                          isActive ? "font-medium text-ink shadow-[inset_0_-2px_0_var(--color-ink)]" : "text-muted hover:text-ink"
                        }`
                      }
                    >
                      {label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="ml-auto hidden min-[1120px]:block">
              <OperatorBox />
            </div>
            <button
              className="ml-auto rounded-md border border-line-strong p-2 text-ink min-[1120px]:hidden"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
            >
              {menuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
          </div>
          {menuOpen && (
            <div id="mobile-menu" className="max-h-[calc(100vh-88px)] space-y-4 overflow-y-auto border-t border-line px-4 py-3 min-[1120px]:hidden">
              <nav aria-label="Screens">
                <ul>
                  {NAV.map(({ to, label, end }) => (
                    <li key={to}>
                      <NavLink
                        to={to}
                        end={end}
                        onClick={() => setMenuOpen(false)}
                        className={({ isActive }) =>
                          `block rounded-md px-3 py-2 text-base no-underline ${isActive ? "bg-raised font-medium text-ink" : "text-muted hover:text-ink"}`
                        }
                      >
                        {label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className="border-t border-line px-3 pt-4">
                <OperatorBox inline />
              </div>
            </div>
          )}
        </header>
      </div>

      <main className="mx-auto w-full min-w-0 max-w-[1680px] flex-1 px-4 py-4 sm:px-6">{children}</main>

      {/* The status line along the foot of the wall: which mode each part is running in, and the time in IST. */}
      <footer className="z-[1000] border-t border-line bg-paper py-2 text-xs leading-4 text-muted lg:sticky lg:bottom-0">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-6 gap-y-1 px-4 sm:px-6">
          <dl className="flex flex-wrap items-center gap-x-6 gap-y-1">
            {modes.map(([name, value]) => (
              <div key={name} className="flex gap-2">
                <dt className="text-faint">{name}</dt>
                <dd className="text-muted">{value}</dd>
              </div>
            ))}
          </dl>
          <span className="ml-auto">
            <WallClock />
          </span>
        </div>
      </footer>
    </div>
  );
}
