import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { DataBadge, ModeChip } from "../components/Badges";
import { PageHeader, Panel } from "../components/Panel";
import { SignalResultCard } from "../components/SignalResultCard";
import { ApiError, apiPost, useApi } from "../lib/api";
import { useSession } from "../lib/session";
import type { Meta, SignalResult } from "../lib/types";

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

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 401) return "Sign in as operator to submit. The dry run needs no sign-in.";
    if (err.problems?.length) return `${err.message} ${err.problems.map((p) => `${p.field}: ${p.message}`).join("; ")}`;
    return err.message;
  }
  return "Could not reach the server.";
}

/** A recorded voice note in Hindi or English becomes text in the report box. Needs a Gnani key on the server. */
function VoiceNote({ enabled, operator, onText }: { enabled: boolean; operator: boolean; onText: (text: string) => void }) {
  const [lang, setLang] = useState("hi");
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!enabled) {
    return <p className="text-xs text-muted">Voice notes are off: there is no Gnani key on this server. Type the report instead.</p>;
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
    <div className="rounded border border-line bg-paper px-3 py-2.5">
      <p className="text-[13px] font-medium text-ink">Or add a voice note</p>
      <p className="mt-0.5 text-xs text-muted">Hindi or English, up to 30 seconds, read by Gnani. Odia speech is not supported.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select className="rounded border border-line-strong bg-card px-2 py-1 text-[13px]" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language of the voice note">
          <option value="hi">Hindi</option>
          <option value="en">English</option>
        </select>
        <input
          type="file"
          accept="audio/*"
          capture
          disabled={busy || !operator}
          aria-label="Record or choose a voice note"
          className="max-w-full text-[13px] file:mr-2 file:rounded file:border file:border-line-strong file:bg-card file:px-2 file:py-1 file:text-[13px] file:font-medium file:text-navy"
          onChange={(e) => void upload(e.target.files?.[0])}
        />
      </div>
      {!operator && <p className="mt-1.5 text-xs text-muted">Voice notes need operator sign-in.</p>}
      {state && (
        <p className="mt-1.5 text-xs text-ink" role="status">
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
      setError(errorText(err));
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
    const three = (samples.data?.samples ?? []).filter((s) => s.group === "Simulia test reports");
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
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel
        title="Free-text report"
        aside={meta.data ? <ModeChip>{meta.data.modes.extraction.label}</ModeChip> : null}
      >
        <form onSubmit={onSubmit} className="space-y-3">
          <div>
            <label htmlFor="report-text" className="block text-[13px] font-medium text-ink">
              What is being reported
            </label>
            <textarea
              id="report-text"
              className="field mt-1 min-h-[132px] resize-y leading-relaxed"
              placeholder="Type the report in English, Hindi or Odia. For example: who is ill, how many, where, what they ate or drank."
              value={text}
              maxLength={4000}
              onChange={(e) => {
                setText(e.target.value);
                setHint(undefined);
              }}
            />
            <p className="mt-1 text-xs text-muted">Names and phone numbers are masked on the server before anything is stored or read.</p>
          </div>
          <div>
            <label htmlFor="report-source" className="block text-[13px] font-medium text-ink">
              Who is reporting
            </label>
            <select id="report-source" className="field mt-1" value={source} onChange={(e) => setSource(e.target.value)}>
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
          {error && (
            <p className="rounded border border-critical bg-critical-soft px-3 py-2 text-sm text-critical" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-quiet" disabled={busy || text.trim().length < 3} onClick={() => void send(false)}>
              Dry run, store nothing
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || text.trim().length < 3 || !operator}>
              Submit report
            </button>
          </div>
          {!operator && <p className="text-xs text-muted">Submitting needs operator sign-in (bottom of the left rail). The dry run is open to everyone.</p>}
          {operator && (
            <p className="text-xs text-muted">
              <button type="button" className="link font-medium" disabled={busy} onClick={() => void runSimulia()}>
                Send the three Simulia test reports in one go
              </button>{" "}
              and open the incident they form.
            </p>
          )}
        </form>

        <div className="mt-5 border-t border-line pt-4">
          <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
            Fill in a sample report <DataBadge simulated />
          </p>
          {[...groups.entries()].map(([group, items]) => (
            <div key={group} className="mt-2.5">
              <p className="text-xs text-muted">{group}</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {items.map((sample) => (
                  <button
                    key={sample.key}
                    type="button"
                    className="rounded border border-dashed border-accent-ink bg-card px-2 py-1 text-xs font-medium text-accent-ink hover:bg-accent-soft"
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
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="What Sanket read">
        {result ? (
          <SignalResultCard result={result} />
        ) : (
          <p className="text-sm text-muted">
            Run a report to see the fields read from it, the rule it meets and where it would be routed. Try the three Simulia test reports in order:
            the second and third join the incident the first one opens.
          </p>
        )}
      </Panel>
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
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const toggle = (symptom: string) => setSymptoms((prev) => (prev.includes(symptom) ? prev.filter((s) => s !== symptom) : [...prev, symptom]));

  return (
    <Panel title="Hostel daily count" aside={<DataBadge simulated />} className="max-w-xl">
      <form onSubmit={submit} className="space-y-3.5">
        <p className="text-[13px] text-muted">One entry a day from the warden. Counts and symptoms only: no child's name is ever asked for.</p>
        <div>
          <label htmlFor="hostel" className="block text-[13px] font-medium text-ink">
            Hostel
          </label>
          <select id="hostel" className="field mt-1" value={key} onChange={(e) => setHostelKey(e.target.value)}>
            {list.map((h) => (
              <option key={h.key} value={h.key}>
                {h.name}
              </option>
            ))}
          </select>
          {key && (
            <Link className="link mt-1 inline-block text-xs" to={`/hostels/${key}`}>
              See this hostel's last 14 days
            </Link>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="present" className="block text-[13px] font-medium text-ink">
              Residents present
            </label>
            <input id="present" className="field mt-1" type="number" inputMode="numeric" min={0} max={5000} required value={present} onChange={(e) => setPresent(e.target.value)} />
          </div>
          <div>
            <label htmlFor="sick" className="block text-[13px] font-medium text-ink">
              Number sick today
            </label>
            <input id="sick" className="field mt-1" type="number" inputMode="numeric" min={0} max={5000} required value={sick} onChange={(e) => setSick(e.target.value)} />
          </div>
        </div>
        <fieldset>
          <legend className="text-[13px] font-medium text-ink">Symptoms seen</legend>
          <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {HOSTEL_SYMPTOMS.map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" className="h-4 w-4 accent-[#14213d]" checked={symptoms.includes(value)} onChange={() => toggle(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="note" className="block text-[13px] font-medium text-ink">
            Note, optional
          </label>
          <input id="note" className="field mt-1" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: water tank cleaned yesterday" />
        </div>
        {error && (
          <p className="rounded border border-critical bg-critical-soft px-3 py-2 text-sm text-critical" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary w-full sm:w-auto" disabled={busy || !operator || !key || present === "" || sick === ""}>
          Send today's count
        </button>
        {!operator && <p className="text-xs text-muted">Sending needs operator sign-in. In the field each warden would have their own key.</p>}
      </form>
      {result && (
        <div className={`mt-4 rounded border px-3 py-2.5 text-sm ${result.flagged ? "border-high bg-high-soft" : "border-line bg-paper"}`}>
          <p className="font-semibold text-ink">
            {result.flagged ? "Flagged: the hostel crossed its threshold." : "Stored. The count is below the threshold."}
          </p>
          {result.rule?.matched.map((line) => (
            <p key={line} className="mt-1 text-[13px] text-ink">
              {line}
            </p>
          ))}
          {result.incident_id && (
            <p className="mt-1.5">
              <Link className="link font-medium" to={`/incidents/${result.incident_id}`}>
                {result.incident_created ? "Open the new incident" : "Open the incident"}
              </Link>
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}

export default function Report() {
  return (
    <div>
      <PageHeader
        title="Report intake"
        lead="Reports reach the hub as free text from health workers, hospitals, ambulance logs and partner apps, or as a daily count from a hostel. This prototype takes test reports only."
      />
      <div className="space-y-5">
        <FreeTextReport />
        <HostelForm />
      </div>
    </div>
  );
}
