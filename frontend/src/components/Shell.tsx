import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { ApiError, useApi } from "../lib/api";
import { syncServerTime, useNow } from "../lib/clock";
import { useSession } from "../lib/session";
import { formatIst, formatIstClock, formatIstTime } from "../lib/time";
import type { Meta } from "../lib/types";

// One word each, so the whole menu sits centred in the bar from 1024 px up.
const NAV = [
  { to: "/", label: "Command", end: true },
  { to: "/replay", label: "Replay" },
  { to: "/readiness", label: "Readiness" },
  { to: "/history", label: "History" },
  { to: "/report", label: "Reports" },
  { to: "/audit", label: "Audit" },
  { to: "/about", label: "About" },
];

function Wordmark() {
  return (
    <NavLink to="/" className="flex shrink-0 items-center gap-2.5 no-underline" aria-label="Sanket, home">
      {/* The mark: a signal going out from one point, as in the favicon. */}
      <svg viewBox="0 0 32 32" width="30" height="30" className="shrink-0" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#14213d" />
        <circle cx="16" cy="16" r="3.2" fill="#e8833a" />
        <path d="M9.2 9.2a9.6 9.6 0 0 0 0 13.6M22.8 9.2a9.6 9.6 0 0 1 0 13.6" fill="none" stroke="#fbfaf6" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
      <span className="font-display text-[21px] font-[680] leading-none text-ink [font-stretch:87.5%]">Sanket</span>
      <span className="text-[17px] leading-none text-faint" lang="or">
        ସଙ୍କେତ
      </span>
    </NavLink>
  );
}

/** Which mode each part of the system is running in, in as few words as will do. Every external service has a local fallback, and this says which one is live. */
function modeRows(meta: Meta | null): string[] {
  if (!meta) return [];
  const feed = meta.modes.official_feed;
  const feedText =
    feed.state === "live" ? `Feed live ${formatIstTime(feed.fetched_at)}` : feed.state === "cached" ? `Feed cached ${formatIst(feed.last_ok_at ?? feed.fetched_at)}` : "Feed not fetched";
  return [meta.modes.extraction.label, meta.modes.cause_model.label, feedText, meta.modes.voice.gnani ? "Voice on" : "Voice off"];
}

function WallClock() {
  const now = useNow(1000);
  // Only the time of day: the date is in every incident's own record.
  return <span className="tabular whitespace-nowrap font-semibold text-muted">{formatIstClock(now).split(", ")[1]}</span>;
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
        <span className="inline-flex items-center gap-2 whitespace-nowrap font-semibold text-ink">
          <span className="h-2 w-2 rounded-full bg-ok" aria-hidden />
          Operator
        </span>
        <button className="whitespace-nowrap text-muted underline decoration-navy-200 underline-offset-[3px] hover:text-ink" onClick={() => void logout()}>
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
        className="field !py-1.5 !text-[15px]"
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
        <button className="btn btn-primary btn-sm" disabled={busy || !passcode}>
          Sign in
        </button>
        <button type="button" className="text-muted underline decoration-navy-200 underline-offset-[3px] hover:text-ink" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <p className="text-[13px] leading-5 text-faint">Reading needs no sign-in. Signing in unlocks reports, tasks and alert drafts.</p>
    </form>
  );
  return (
    <div className="relative" ref={box}>
      {!(inline && open) && (
        <button className="btn btn-quiet btn-sm whitespace-nowrap" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Operator sign-in
        </button>
      )}
      {open && (inline ? form : <div className="absolute right-0 top-full z-10 mt-2 w-76 rounded-[14px] border border-line bg-card p-4 shadow-[0_18px_48px_rgb(20_33_61/0.18)]">{form}</div>)}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const meta = useApi<Meta>("/meta", 60000);
  if (meta.data) syncServerTime(meta.data.now);
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const modes = modeRows(meta.data);
  const header = useRef<HTMLElement>(null);
  const footer = useRef<HTMLElement>(null);

  // The bar has no rule under it until the page has scrolled beneath it.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 2);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Pages that fill the screen (the command view) need the height the bar and the foot take up.
  useEffect(() => {
    const measure = () => {
      const taken = (header.current?.offsetHeight ?? 0) + (footer.current?.offsetHeight ?? 0);
      document.documentElement.style.setProperty("--chrome", `${taken}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (header.current) observer.observe(header.current);
    if (footer.current) observer.observe(footer.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <header ref={header} className={`sticky top-0 z-[1100] bg-paper transition-shadow ${scrolled || menuOpen ? "shadow-[0_1px_0_var(--color-line)]" : ""}`}>
        <div className="mx-auto grid h-16 max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 sm:px-6">
          <div className="col-start-1 flex items-center gap-3">
            <Wordmark />
            {/* Shown on every page, beside the name: this is a prototype and must never pass for an official system. The full sentence is in the foot. */}
            <span className="chip whitespace-nowrap bg-raised text-muted" title="Prototype, not an official alert system">
              <span>
                Prototype<span className="hidden xl:inline">, not official</span>
              </span>
            </span>
          </div>
          <nav aria-label="Screens" className="col-start-2 hidden h-full lg:block">
            <ul className="flex h-full items-stretch gap-1">
              {NAV.map(({ to, label, end }) => (
                <li key={to} className="flex">
                  <NavLink
                    to={to}
                    end={end}
                    className={({ isActive }) =>
                      `flex items-center whitespace-nowrap px-3 text-[15px] font-[560] no-underline transition-colors ${
                        isActive ? "text-ink shadow-[inset_0_-2px_0_var(--color-ink)]" : "text-muted hover:text-ink"
                      }`
                    }
                  >
                    {label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="col-start-3 flex justify-end">
            <div className="hidden lg:block">
              <OperatorBox />
            </div>
            <button
              className="rounded-[10px] p-2.5 text-ink hover:bg-raised lg:hidden"
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <div id="mobile-menu" className="max-h-[calc(100vh-64px)] space-y-4 overflow-y-auto px-4 pb-5 lg:hidden">
            <nav aria-label="Screens">
              <ul>
                {NAV.map(({ to, label, end }) => (
                  <li key={to}>
                    <NavLink
                      to={to}
                      end={end}
                      onClick={() => setMenuOpen(false)}
                      className={({ isActive }) => `block rounded-[10px] px-3 py-2.5 text-[17px] font-[560] no-underline ${isActive ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}
                    >
                      {label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="px-3">
              <OperatorBox inline />
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 pb-10 pt-4 sm:px-6">{children}</main>

      {/* The status line, under one rule: the prototype notice, the mode of each service, the map credit and the time in IST.
          Items are set apart by space, not by separators. */}
      <footer ref={footer} className="z-[1000] border-t border-line bg-paper py-1.5 text-[12.5px] leading-5 text-faint lg:sticky lg:bottom-0">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-center gap-x-5 gap-y-0.5 px-4 text-center sm:px-6">
          <span className="font-semibold text-muted" role="note">
            Prototype, not an official alert system
          </span>
          {[...modes, "Map: DataMeet, CC BY 2.5 IN"].map((item) => (
            <span key={item} className="whitespace-nowrap">
              {item}
            </span>
          ))}
          <WallClock />
        </div>
      </footer>
    </div>
  );
}
