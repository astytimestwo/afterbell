import { ArrowRight, Check, Lock, ShieldCheck } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { DataBadge, ModeChip } from "../components/Badges";
import { LoadState, PageHeader, Panel } from "../components/Panel";
import { SignalResultBlank, SignalResultCard } from "../components/SignalResultCard";
import { ApiError, apiPost, useApi } from "../lib/api";
import { useSession } from "../lib/session";
import type { Meta, SignalResult } from "../lib/types";
import { DailyBars, hostelLine, type HostelData } from "./Hostel";

type Sample = { key: string; group: string; label: string; source: string; channel: string; text: string; hazard_hint?: string };
type Samples = { samples: Sample[]; symptoms: { key: string; label: string }[] };
type HostelList = { hostels: { key: string; name: string; district: string; residents: number }[] };
type HostelResult = {
  hostel: string;
  report_date: string;
  sick: number;
  present: number;
  flagged: boolean;
  rule: { label: string; matched: string[] } | null;
  incident_id: string | null;
  incident_created: boolean;
};

const SOURCES = [
  ["unknown", "Not stated"],
  ["health_worker", "Health worker"],
  ["hostel_warden", "Hostel warden"],
  ["hospital", "Hospital or health centre"],
  ["ambulance", "Ambulance log"],
  ["citizen", "Citizen"],
];

const HOSTEL_SYMPTOMS = [
  ["fever", "Fever"],
  ["vomiting", "Vomiting"],
  ["loose_motion", "Loose motion"],
  ["abdominal_pain", "Stomach pain"],
  ["jaundice", "Yellow eyes"],
  ["rash", "Rash"],
  ["cough", "Cough"],
  ["headache", "Headache"],
];

// The sample group the one-go demo sends, in order.
const SIMULIA = "Simulia test reports";

const TABS = [
  { key: "text", label: "Free-text report" },
  { key: "hostel", label: "Hostel daily count" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

// Labels sit above their fields; one size and weight for all of them.
const LABEL = "block text-[15px] font-semibold leading-[22px] text-ink";

function errorText(err: unknown, unauthorised: string): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return unauthorised;
    if (err.problems?.length) return `${err.message} ${err.problems.map((p) => `${p.field}: ${p.message}`).join("; ")}`;
    return err.message;
  }
  return "Could not reach the server.";
}

function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="mt-4 rounded-[10px] bg-critical-soft px-4 py-3 text-sm text-critical" role="alert">
      {error}
    </p>
  );
}

/** A recorded voice note in Hindi or English becomes text in the report box. Needs a Gnani key on the server. */
function VoiceNote({ enabled, operator, onText }: { enabled: boolean; operator: boolean; onText: (text: string) => void }) {
  const [lang, setLang] = useState("hi");
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!enabled) {
    return <p className="text-[13px] leading-5 text-faint">Voice notes are off: no Gnani key on this server.</p>;
  }
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setState("Reading the voice note…");
    try {
      const form = new FormData();
      form.append("audio_file", file);
      form.append("lang", lang);
      const response = await fetch("/api/v1/voice/transcribe", { method: "POST", body: form, credentials: "same-origin", headers: { "X-Sanket-Request": "1" } });
      const body = (await response.json().catch(() => null)) as { transcript?: string; detail?: string } | null;
      if (!response.ok || !body?.transcript) throw new Error(body?.detail ?? "The voice note could not be read.");
      onText(body.transcript);
      setState("Voice note added to the report box. Check it before sending.");
    } catch (err) {
      setState(err instanceof Error ? err.message : "The voice note could not be read.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <p className={LABEL}>Or add a voice note</p>
      <p className="mt-0.5 text-[13px] leading-5 text-muted">Hindi or English, up to 30 seconds, read by Gnani. Odia speech is not supported.</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <select className="field w-auto py-1.5 text-[15px]" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language of the voice note">
          <option value="hi">Hindi</option>
          <option value="en">English</option>
        </select>
        <input
          type="file"
          accept="audio/*"
          capture
          disabled={busy || !operator}
          aria-label="Record or choose a voice note"
          className="max-w-full text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-[8px] file:border-0 file:bg-card file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-ink file:shadow-[inset_0_0_0_1px_var(--color-line-strong)] disabled:file:cursor-not-allowed disabled:file:bg-raised disabled:file:text-faint disabled:file:shadow-none"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
      </div>
      {!operator && <p className="mt-2 text-[13px] leading-5 text-faint">Voice notes need operator sign-in.</p>}
      {state && (
        <p className="mt-2 text-[13px] leading-5 text-ink" role="status">
          {state}
        </p>
      )}
    </div>
  );
}

function FreeTextReport() {
  const { operator } = useSession();
  const navigate = useNavigate();
  const samples = useApi<Samples>("/samples");
  const meta = useApi<Meta>("/meta");
  const [text, setText] = useState("");
  const [source, setSource] = useState("unknown");
  const [hint, setHint] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<SignalResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const groups = new Map<string, Sample[]>();
  for (const sample of samples.data?.samples ?? []) {
    groups.set(sample.group, [...(groups.get(sample.group) ?? []), sample]);
  }

  const send = async (store: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const body = { text, source, ...(hint ? { hazard_hint: hint } : {}) };
      setResult(await apiPost<SignalResult>(store ? "/signals" : "/signals/preview", body));
    } catch (err) {
      setError(errorText(err, "Sign in as operator to submit. Reading a report needs no sign-in."));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(operator);
  };

  // For demos: send the three Simulia test reports one after another, then open the incident they form.
  const runSimulia = async () => {
    const three = (samples.data?.samples ?? []).filter((s) => s.group === SIMULIA);
    if (three.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      let last: SignalResult | null = null;
      for (const sample of three) {
        setText(sample.text);
        last = await apiPost<SignalResult>("/signals", { text: sample.text, source: sample.source, channel: sample.channel });
        setResult(last);
      }
      if (last?.incident_id) navigate(`/incidents/${last.incident_id}`);
    } catch (err) {
      setError(errorText(err, "Sign in as operator to submit. Reading a report needs no sign-in."));
    } finally {
      setBusy(false);
    }
  };

  const short = text.trim().length < 3;

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="min-w-0 space-y-8">
        <div role="group" aria-labelledby="samples-title">
          <p id="samples-title" className="flex items-center gap-2.5 text-[15px] font-semibold leading-[22px] text-ink">
            Try a sample <DataBadge simulated />
          </p>
          <div className="mt-3 space-y-2.5">
            {[...groups.entries()].map(([group, items]) => (
              <div key={group} role="group" aria-label={group} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-4">
                <span className="text-[13px] text-faint sm:w-[136px] sm:shrink-0 sm:leading-8">{group}</span>
                <div className="flex flex-wrap gap-2">
                  {items.map((sample) => (
                    <button
                      key={sample.key}
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => {
                        setText(sample.text);
                        setSource(SOURCES.some(([v]) => v === sample.source) ? sample.source : "unknown");
                        setHint(sample.hazard_hint);
                        setResult(null);
                      }}
                    >
                      {sample.label}
                    </button>
                  ))}
                  {operator && group === SIMULIA && (
                    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runSimulia()}>
                      Send all three Simulia reports
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={onSubmit} className="space-y-7">
          <div>
            <label htmlFor="report-text" className={LABEL}>
              What is being reported
            </label>
            <textarea
              id="report-text"
              className="field mt-2 min-h-[200px] resize-y"
              placeholder="Who is ill, how many, where, what they ate or drank"
              aria-describedby="report-text-note"
              value={text}
              maxLength={4000}
              onChange={(e) => {
                setText(e.target.value);
                setHint(undefined);
              }}
            />
            <p id="report-text-note" className="mt-2 flex items-start gap-1.5 text-[13px] leading-5 text-muted">
              <ShieldCheck size={15} className="mt-[2.5px] shrink-0" aria-hidden />
              Names and phone numbers are masked on the server before anything is stored or read.
            </p>
          </div>
          <div>
            <label htmlFor="report-source" className={LABEL}>
              Who is reporting
            </label>
            <select id="report-source" className="field mt-2 sm:w-[320px]" value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <VoiceNote
            enabled={Boolean(meta.data?.modes.voice.gnani)}
            operator={operator}
            onText={(value) => {
              setText(value);
              setHint(undefined);
            }}
          />
          <div>
            {operator ? (
              <div className="flex flex-wrap gap-3">
                <button type="submit" className="btn btn-primary" disabled={busy || short || !operator}>
                  Submit to the hub
                </button>
                <button type="button" className="btn btn-quiet" disabled={busy || short} onClick={() => void send(false)}>
                  Read only, store nothing
                </button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-3">
                  <button type="button" className="btn btn-primary" disabled={busy || short} onClick={() => void send(false)}>
                    Read this report
                  </button>
                  <button type="submit" className="btn btn-quiet" disabled aria-describedby="submit-note">
                    <Lock size={16} aria-hidden /> Submit to the hub
                  </button>
                </div>
                <p id="submit-note" className="mt-3 text-[13px] leading-5 text-faint">
                  Reading stores nothing. Submitting needs operator sign-in.
                </p>
              </>
            )}
            <ErrorNote error={error} />
          </div>
        </form>
      </div>

      <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
        {/* Once a result is shown it carries its own mode chip, so the title row keeps only the title. */}
        <Panel title="What Sanket read" aside={!result && meta.data ? <ModeChip>{meta.data.modes.extraction.label}</ModeChip> : null}>
          {result ? (
            <SignalResultCard result={result} />
          ) : (
            <>
              <SignalResultBlank />
              <p className="mt-6 text-sm text-muted">
                Pick a sample or type a report, then read it. The second and third Simulia reports join the incident the first one opens.
              </p>
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}

/** What the hub did with today's count: flagged, with the rule lines and the incident, or stored below the threshold. */
function HostelOutcome({ result }: { result: HostelResult }) {
  if (!result.flagged) {
    return <p className="mb-5 rounded-[12px] bg-raised p-4 text-[15px] font-semibold leading-[22px] text-ink">Stored. The count is below the threshold.</p>;
  }
  return (
    <div className="mb-5 rounded-[12px] bg-high-soft p-4">
      <p className="text-[15px] font-semibold leading-[22px] text-ink">Flagged: the hostel crossed its threshold.</p>
      {result.rule && result.rule.matched.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {result.rule.matched.map((line) => (
            <li key={line} className="flex gap-2 text-[15px] leading-[22px] text-ink">
              <Check size={16} className="mt-[3px] shrink-0 text-muted" aria-hidden />
              {line}
            </li>
          ))}
        </ul>
      )}
      {result.incident_id && (
        <Link className="btn btn-primary btn-sm mt-3.5 no-underline" to={`/incidents/${result.incident_id}`}>
          {result.incident_created ? "Open the new incident" : "Open the incident"} <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </div>
  );
}

function HostelForm() {
  const { operator } = useSession();
  const hostels = useApi<HostelList>("/hostels");
  const [hostelKey, setHostelKey] = useState("");
  const [present, setPresent] = useState("");
  const [sick, setSick] = useState("");
  const [symptoms, setSymptoms] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<HostelResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const list = hostels.data?.hostels ?? [];
  const key = hostelKey || list[0]?.key || "";
  const hostel = useApi<HostelData>(key ? `/hostels/${key}` : null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setResult(
        await apiPost<HostelResult>(`/hostels/${key}/reports`, {
          present: Number(present),
          sick: Number(sick),
          symptoms,
          note,
        }),
      );
      hostel.reload();
    } catch (err) {
      setError(errorText(err, "Sign in as operator to send the count."));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (symptom: string) => setSymptoms((prev) => (prev.includes(symptom) ? prev.filter((s) => s !== symptom) : [...prev, symptom]));
  const days = hostel.data?.reports ?? [];

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <form onSubmit={submit} className="min-w-0 space-y-7">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px] leading-[22px] text-muted">
          One entry a day from the warden. Counts and symptoms only: no child's name is ever asked for. <DataBadge simulated />
        </p>
        <div>
          <label htmlFor="hostel" className={LABEL}>
            Hostel
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
            <select
              id="hostel"
              className="field sm:w-[440px]"
              value={key}
              onChange={(e) => {
                setHostelKey(e.target.value);
                setResult(null);
              }}
            >
              {list.map((h) => (
                <option key={h.key} value={h.key}>
                  {h.name}
                </option>
              ))}
            </select>
            {key && (
              <Link className="link text-sm" to={`/hostels/${key}`}>
                See the last 14 days
              </Link>
            )}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:max-w-[440px]">
          <div>
            <label htmlFor="present" className={LABEL}>
              Residents present
            </label>
            <input id="present" className="field mt-2" type="number" inputMode="numeric" min={0} max={5000} required value={present} onChange={(e) => setPresent(e.target.value)} />
          </div>
          <div>
            <label htmlFor="sick" className={LABEL}>
              Number sick today
            </label>
            <input id="sick" className="field mt-2" type="number" inputMode="numeric" min={0} max={5000} required value={sick} onChange={(e) => setSick(e.target.value)} />
          </div>
        </div>
        <fieldset>
          <legend className={LABEL}>Symptoms seen</legend>
          <div className="mt-2 flex flex-wrap gap-2 sm:max-w-[440px]">
            {HOSTEL_SYMPTOMS.map(([value, label]) => (
              <button key={value} type="button" className="seg" aria-pressed={symptoms.includes(value)} onClick={() => toggle(value)}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="note" className={LABEL}>
            Note, optional
          </label>
          <input id="note" className="field mt-2 sm:max-w-[440px]" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: water tank cleaned yesterday" />
        </div>
        <div>
          <button className="btn btn-primary" disabled={busy || !operator || !key || present === "" || sick === ""}>
            Send today's count
          </button>
          {!operator && <p className="mt-3 text-[13px] leading-5 text-faint">Sending needs operator sign-in. In the field each warden would have their own key.</p>}
          <ErrorNote error={error} />
        </div>
      </form>

      <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
        <Panel title="This hostel" aside={hostel.data ? <DataBadge simulated={hostel.data.is_simulated} /> : null}>
          {result && <HostelOutcome result={result} />}
          <LoadState loading={(hostels.loading || hostel.loading) && !hostel.data} error={hostel.data ? null : (hostel.error ?? hostels.error)}>
            {hostel.data && (
              <>
                <p className="text-[15px] font-semibold leading-[22px] text-ink">{hostel.data.name}</p>
                <p className="text-[13px] leading-5 text-muted">{hostelLine(hostel.data)}</p>
                <p className="mt-5 text-[13px] leading-5 text-muted">Children sick each day</p>
                {days.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">No daily counts have been filed</p>
                ) : (
                  // The last seven days on record: the span the rule's average looks back over.
                  <DailyBars reports={days.slice(-7)} compact className="mt-2" />
                )}
                <p className="mt-4 text-[13px] leading-5 text-muted">Rule: {hostel.data.rule.rule_text}</p>
              </>
            )}
          </LoadState>
        </Panel>
      </div>
    </div>
  );
}

export default function Report() {
  const [params, setParams] = useSearchParams();
  const active: TabKey = params.get("form") === "hostel" ? "hostel" : "text";
  const tabs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});

  // The chosen form lives in the address, so a link can open the hostel count directly.
  const choose = (next: TabKey) =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        if (next === "hostel") updated.set("form", "hostel");
        else updated.delete("form");
        return updated;
      },
      { replace: true },
    );

  // Arrow keys move between the two tabs (and choose them), as in any tab list.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((t) => t.key === active);
    const target =
      event.key === "ArrowRight" ? (index + 1) % TABS.length : event.key === "ArrowLeft" ? (index - 1 + TABS.length) % TABS.length : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null;
    if (target === null) return;
    event.preventDefault();
    const next = TABS[target].key;
    choose(next);
    tabs.current[next]?.focus();
  };

  return (
    <div>
      <PageHeader
        title="Report intake"
        lead="Free text from health workers, hospitals, ambulance logs and partner apps, or a hostel's daily count. This prototype takes test reports only."
      />
      <div role="tablist" aria-label="Kind of report" className="mb-9 flex gap-1 rounded-[12px] bg-raised p-1 sm:inline-flex" onKeyDown={onKeyDown}>
        {TABS.map((tab) => (
          <button
            key={tab.key}
            ref={(element) => {
              tabs.current[tab.key] = element;
            }}
            type="button"
            role="tab"
            id={`report-tab-${tab.key}`}
            aria-selected={active === tab.key}
            aria-controls={`report-panel-${tab.key}`}
            tabIndex={active === tab.key ? 0 : -1}
            className="seg flex-1 px-4 py-2 text-[15px] sm:flex-none"
            onClick={() => choose(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/* Both forms stay mounted, so a half-typed report survives a look at the other tab. */}
      <div role="tabpanel" id="report-panel-text" aria-labelledby="report-tab-text" hidden={active !== "text"}>
        <FreeTextReport />
      </div>
      <div role="tabpanel" id="report-panel-hostel" aria-labelledby="report-tab-hostel" hidden={active !== "hostel"}>
        <HostelForm />
      </div>
    </div>
  );
}
