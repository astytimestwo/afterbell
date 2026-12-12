import { Activity, ClipboardList, Database, History, LayoutDashboard, Menu, PlayCircle, ShieldCheck, Siren, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ApiError, useApi } from "../lib/api";
import { syncServerTime } from "../lib/clock";
import { useSession } from "../lib/session";
import { formatIst, formatIstTime } from "../lib/time";
import type { Meta } from "../lib/types";

const NAV = [
  { to: "/", label: "Command view", icon: LayoutDashboard, end: true },
  { to: "/replay", label: "Simulia replay", icon: PlayCircle },
  { to: "/readiness", label: "Readiness", icon: Activity },
  { to: "/history", label: "History", icon: History },
  { to: "/report", label: "Report intake", icon: ClipboardList },
  { to: "/audit", label: "Audit", icon: ShieldCheck },
  { to: "/about", label: "About the data", icon: Database },
];

function Wordmark() {
  return (
    <NavLink to="/" className="flex items-center gap-2.5 no-underline" aria-label="Sanket, home">
      <span className="grid h-9 w-9 place-items-center rounded-md bg-accent text-navy">
        <Siren size={19} strokeWidth={2.2} aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block font-display text-lg font-semibold text-white">Sanket</span>
        <span className="block text-xs text-navy-200" lang="or">
          ସଙ୍କେତ
        </span>
      </span>
    </NavLink>
  );
}

function ModeLegend({ meta }: { meta: Meta | null }) {
  if (!meta) return null;
  const feed = meta.modes.official_feed;
  const feedText =
    feed.state === "live"
      ? `Live, fetched ${formatIstTime(feed.fetched_at)}`
      : feed.state === "cached"
        ? `Cached, ${formatIst(feed.last_ok_at ?? feed.fetched_at)}`
        : "Not fetched yet";
  const rows = [
    ["Report reader", meta.modes.extraction.label],
    ["Cause model", meta.modes.cause_model.label],
    ["Official feed", feedText],
    ["Voice", meta.modes.voice.label],
  ];
  return (
    <dl className="space-y-1.5 text-xs">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt className="text-navy-200">{name}</dt>
          <dd className="font-medium text-white">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function OperatorBox() {
  const { operator, loginAvailable, ready, login, logout } = useSession();
  const [open, setOpen] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!ready) return null;
  if (operator) {
    return (
      <div className="text-xs">
        <p className="font-medium text-white">Signed in as operator</p>
        <button className="mt-1 text-navy-200 underline underline-offset-2 hover:text-white" onClick={() => void logout()}>
          Sign out
        </button>
      </div>
    );
  }
  if (!loginAvailable) {
    return <p className="text-xs text-navy-200">Operator sign-in is not set up on this server. Everything can still be read.</p>;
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
  if (!open) {
    return (
      <div className="text-xs">
        <p className="text-navy-200">Reading needs no sign-in.</p>
        <button className="mt-1 font-medium text-white underline underline-offset-2" onClick={() => setOpen(true)}>
          Operator sign-in
        </button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-2 text-xs">
      <label className="block text-navy-200" htmlFor="passcode">
        Operator passcode
      </label>
      <input
        id="passcode"
        type="password"
        autoComplete="current-password"
        className="w-full rounded border border-navy-500 bg-navy-800 px-2 py-1.5 text-sm text-white"
        value={passcode}
        onChange={(e) => setPasscode(e.target.value)}
        autoFocus
      />
      {error && (
        <p className="text-[#ffb4a8]" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button className="btn btn-accent !py-1 !text-xs" disabled={busy || !passcode}>
          Sign in
        </button>
        <button type="button" className="text-navy-200 underline underline-offset-2" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const meta = useApi<Meta>("/meta", 60000);
  if (meta.data) syncServerTime(meta.data.now);
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const wide = location.pathname === "/" || location.pathname.startsWith("/replay");

  const navLinks = (onNavigate?: () => void) => (
    <nav aria-label="Screens">
      <ul className="space-y-0.5">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded px-2.5 py-2 text-sm no-underline transition-colors ${
                  isActive ? "bg-navy-700 font-semibold text-white" : "text-navy-100 hover:bg-navy-800 hover:text-white"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon size={17} className={isActive ? "text-accent" : "text-navy-200"} aria-hidden />
                  {label}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      {/* Shown on every page: this is a prototype and must never pass for an official system. */}
      <div className="sticky top-0 z-[1100] bg-accent px-3 py-1 text-center text-[13px] font-semibold text-navy" role="note">
        Prototype, not an official alert system. Reports, stock and incidents here are simulated.
      </div>

      <div className="flex flex-1 flex-col lg:flex-row">
        {/* Phone and tablet: a top bar with a menu. */}
        <header className="flex items-center justify-between bg-navy px-4 py-2.5 lg:hidden">
          <Wordmark />
          <button
            className="rounded border border-navy-500 p-1.5 text-white"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
          >
            {menuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </header>
        {menuOpen && (
          <div id="mobile-menu" className="space-y-4 bg-navy px-3 pb-4 lg:hidden">
            {navLinks(() => setMenuOpen(false))}
            <div className="border-t border-navy-700 px-2.5 pt-3">
              <OperatorBox />
            </div>
          </div>
        )}

        {/* Desktop: a fixed rail. */}
        <aside className="sticky top-[27px] hidden h-[calc(100vh-27px)] w-[232px] shrink-0 flex-col bg-navy px-3 py-4 lg:flex">
          <div className="px-1.5">
            <Wordmark />
            <p className="mt-2.5 text-xs leading-snug text-navy-200">Response hub for sudden health emergencies in Odisha</p>
          </div>
          <div className="mt-5 flex-1 overflow-y-auto">{navLinks()}</div>
          <div className="space-y-4 border-t border-navy-700 px-1.5 pt-4">
            <ModeLegend meta={meta.data} />
            <OperatorBox />
          </div>
        </aside>

        <main className={`min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-6 ${wide ? "" : "mx-auto w-full max-w-[1180px]"}`}>{children}</main>
      </div>
    </div>
  );
}
