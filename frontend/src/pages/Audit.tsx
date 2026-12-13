import { Cpu } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { DataBadge, ModeChip, SourceLink } from "../components/Badges";
import { CountUp, InfoTip, ReadingGroup, rise } from "../components/Focus";
import { LoadState, PageHeader, Panel, Section } from "../components/Panel";
import { useApi } from "../lib/api";
import { formatIst } from "../lib/time";
import { useSession } from "../lib/session";
import type { AiCall, AuditLog, LearningLoop, Meta } from "../lib/types";

const REFRESH_MS = 20000;
const RETRY = "The page tries again every 20 seconds.";
// Read on 12 December 2026: the receipt is Ed25519 over an allowlist of receipt fields, checkable with the published public key.
const RECEIPTS_DOC = "https://www.withprune.com/docs/receipts";

const PURPOSES: Record<string, string> = {
  extraction: "Read a report",
  alert_translation: "Translate an alert",
  briefing: "Write a briefing",
};

/** What went wrong, then what happens next. useApi keeps retrying on its interval. */
function failure(error: string | null, next: string): string | null {
  return error ? `${error.trim().replace(/\.?$/, ".")} ${next}` : null;
}

function purposeLabel(purpose: string): string {
  if (PURPOSES[purpose]) return PURPOSES[purpose];
  const words = purpose.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Not stated";
}

/** The server's line for the queue ("3 confirmed outcomes queued for ..."), less the number, which is drawn as a figure. */
function queueCaption(label: string): string {
  const words = label.replace(/^\s*\d[\d,]*\s+/, "");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The staggered entrance, for blocks whose component takes no style of its own. */
function Rise({ i, className = "", children }: { i: number; className?: string; children: ReactNode }) {
  const r = rise(i);
  return (
    <div className={`${r.className} ${className}`} style={r.style}>
      {children}
    </div>
  );
}

/** A value the call did not carry, or carried as empty. Quiet, but always a word. */
function Quiet({ children }: { children: ReactNode }) {
  return <span className="text-muted">{children}</span>;
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-[6px] bg-raised px-1.5 py-0.5 font-mono text-[13px] text-ink">{children}</code>;
}

/** One of the three columns of the summary sheet: a title, a tag or an "i" beside it, then what it holds. */
function Column({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h2 className="text-[15px] font-semibold leading-5">{title}</h2>
        {aside}
      </div>
      <div className="mt-3">{children}</div>
    </div>
  );
}

/** A figure and what it counts. The term comes first for screen readers; the number is drawn first. */
function Count({ label, value }: { label: ReactNode; value: number }) {
  return (
    <div className="flex flex-col-reverse gap-1.5">
      <dt className="text-sm leading-5 text-muted">{label}</dt>
      <dd className="figure text-[40px] text-ink">
        <CountUp value={value} />
      </dd>
    </div>
  );
}

// The header row stays in view while the rows scroll under it, so it needs the sheet's ground and its own hairline.
const TH = "sticky top-0 z-10 bg-card py-2.5 pr-3 text-[13px] font-semibold text-muted shadow-[inset_0_-1px_0_var(--color-line)]";

function CallRow({ call }: { call: AiCall }) {
  const local = call.local_redactions.filter((r) => r.count > 0);
  const gateway = call.gateway_fields_masked;
  const signature = call.receipt_signature;
  return (
    <tr className="border-b border-line align-top last:border-0">
      <td className="tabular whitespace-nowrap py-3 pl-5 pr-3 text-ink">{formatIst(call.at)}</td>
      <td className="whitespace-nowrap py-3 pr-3 text-ink">
        {purposeLabel(call.purpose)}
        {call.signal_id && <span className="block text-[13px] text-muted">Report {call.signal_id}</span>}
      </td>
      <td className="whitespace-nowrap py-3 pr-3 text-ink">{call.model_requested ?? <Quiet>Not set</Quiet>}</td>
      <td className="whitespace-nowrap py-3 pr-3 text-ink">{call.model_answered ?? <Quiet>Not reported</Quiet>}</td>
      <td className="whitespace-nowrap py-3 pr-3 text-ink">{call.cache_hit === null ? <Quiet>Not reported</Quiet> : call.cache_hit ? "Hit" : "Miss"}</td>
      <td className="min-w-[7.5rem] py-3 pr-3 text-ink">
        {local.length > 0 ? local.map((r) => `${r.count} ${r.kind}`).join(", ") : <Quiet>Nothing</Quiet>}
      </td>
      <td className="min-w-[7.5rem] py-3 pr-3 text-ink">
        {gateway === null ? <Quiet>Not reported</Quiet> : gateway.length > 0 ? gateway.join(", ") : <Quiet>Nothing</Quiet>}
      </td>
      <td className="whitespace-nowrap py-3 pr-3">
        {signature ? (
          <>
            <span className="tabular text-[13px] text-ink" title={signature}>
              {signature.length > 16 ? `${signature.slice(0, 16)}…` : signature}
            </span>
            {call.receipt_signing_key_id && <span className="block text-[13px] text-muted">{call.receipt_signing_key_id}</span>}
          </>
        ) : (
          <Quiet>None</Quiet>
        )}
      </td>
      <td className="py-3 pr-5">
        {call.ok ? (
          <span className="whitespace-nowrap">
            <span className="font-semibold text-ok">OK</span>
            {call.latency_ms !== null && <span className="tabular text-muted"> {call.latency_ms} ms</span>}
          </span>
        ) : (
          <span className="block min-w-[10rem] max-w-[18rem] break-words font-semibold text-critical">Failed{call.error ? `: ${call.error}` : ""}</span>
        )}
      </td>
    </tr>
  );
}

/** The calls, newest first. Up to 200 come back, so the list scrolls inside its sheet under a header that stays put. */
function CallsTable({ calls }: { calls: AiCall[] }) {
  return (
    <div className="max-h-[70vh] overflow-auto">
      <table className="w-full min-w-[1000px] text-left text-sm">
        <caption className="sr-only">AI calls, newest first</caption>
        <thead>
          <tr className="align-bottom">
            <th scope="col" className={`${TH} pl-5`}>
              Time
            </th>
            <th scope="col" className={TH}>
              Purpose
            </th>
            <th scope="col" className={TH}>
              Model asked for
            </th>
            <th scope="col" className={TH}>
              Model that answered
            </th>
            <th scope="col" className={TH}>
              Cache
            </th>
            <th scope="col" className={TH}>
              Masked locally
            </th>
            <th scope="col" className={TH}>
              Masked by gateway
            </th>
            <th scope="col" className={TH}>
              Signed receipt
            </th>
            <th scope="col" className={`${TH} pr-5`}>
              Result
            </th>
          </tr>
        </thead>
        <tbody>
          {calls.map((call) => (
            <CallRow key={call.id} call={call} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** No calls yet: one line on why, and the rest behind a fold. */
function NoCalls({ llmEnabled }: { llmEnabled: boolean }) {
  return (
    <div className="flex items-start gap-4 px-5 py-6">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-raised text-muted">
        <Cpu size={20} aria-hidden />
      </span>
      {/* Full width, so the fold's chevron sits at the sheet's right edge like every other fold; the reading keeps its measure. */}
      <div className="min-w-0 flex-1 pt-2">
        {llmEnabled ? (
          <>
            <p className="text-base font-semibold leading-6 text-ink">No AI calls have been made yet.</p>
            <ReadingGroup variant="inline" level={3} title={<span className="text-muted">How to make one</span>} className="mt-1">
              <p className="max-w-[72ch] text-[15px] leading-6 text-muted">
                Submitting a report from{" "}
                <Link className="link" to="/report">
                  Report intake
                </Link>{" "}
                will create one. Submitting needs operator sign-in; the dry run uses the rule-based reader and makes no AI call. This list checks for new
                calls every 20 seconds.
              </p>
            </ReadingGroup>
          </>
        ) : (
          <>
            <p className="text-base font-semibold leading-6 text-ink">No AI calls have been made, because the report reader is in rule-based mode.</p>
            <ReadingGroup variant="inline" level={3} title={<span className="text-muted">How to turn the gateway on</span>} className="mt-1">
              <p className="max-w-[72ch] text-[15px] leading-6 text-muted">
                It reads reports with keyword rules and makes no AI calls. Setting <Code>PRUNE_API_KEY</Code> and <Code>LLM_MODEL</Code> on the server turns
                on the gateway.
              </p>
            </ReadingGroup>
          </>
        )}
      </div>
    </div>
  );
}

export default function Audit() {
  const audit = useApi<AuditLog>("/audit", REFRESH_MS);
  const loop = useApi<LearningLoop>("/learning-loop", REFRESH_MS);
  const { operator } = useSession();
  const meta = useApi<Meta>("/meta", 60000);

  const log = audit.data;
  const extraction = meta.data?.modes.extraction;
  const byRules = log?.signals_by_extraction_mode.rules ?? 0;
  const byLlm = log?.signals_by_extraction_mode.llm ?? 0;
  const total = log?.total_calls ?? 0;
  const totalText = log
    ? total > log.calls.length
      ? `Newest ${log.calls.length} of ${total} calls`
      : `${total} call${total === 1 ? "" : "s"} in total`
    : null;

  return (
    <div>
      <PageHeader
        title="Audit"
        lead="Every AI call Afterbell makes."
        aside={<InfoTip label="What is recorded">Every AI call Afterbell makes, with what the gateway reported about it.</InfoTip>}
      />

      {/* Raised above the blocks after it, so the learning loop's open "i" note is not drawn under them. */}
      <Rise i={0} className="relative z-10">
        <Panel>
          <div className="grid gap-8 md:grid-cols-3">
            <Column title="Report reader">
              <LoadState loading={meta.loading && !meta.data} error={meta.data ? null : failure(meta.error, "The page tries again every minute.")}>
                {extraction && (
                  <div className="space-y-2.5">
                    <ModeChip tone={extraction.mode === "llm" ? "live" : "plain"}>{extraction.label}</ModeChip>
                    <p className="text-[15px] leading-[22px] text-ink">
                      {extraction.model ? (
                        <>
                          Model asked for: <span className="font-semibold">{extraction.model}</span>
                        </>
                      ) : (
                        "No model is used: reports are read with keyword rules."
                      )}
                    </p>
                  </div>
                )}
              </LoadState>
            </Column>

            <Column title="Stored reports" aside={<DataBadge simulated />}>
              <LoadState loading={audit.loading && !log} error={log ? null : failure(audit.error, RETRY)}>
                {log && (
                  <>
                    <dl className="grid grid-cols-2 gap-4">
                      <Count label="Read by rules" value={byRules} />
                      <Count label="Read by the LLM" value={byLlm} />
                    </dl>
                    <p className="mt-3 text-[13px] leading-5 text-muted">Every stored report is a test report.</p>
                  </>
                )}
              </LoadState>
            </Column>

            <Column
              title="Learning loop"
              aside={
                loop.data && (
                  <InfoTip label={<span className="sr-only">How the learning loop works</span>} align="right">
                    {loop.data.note}
                  </InfoTip>
                )
              }
            >
              <LoadState loading={loop.loading && !loop.data} error={loop.data ? null : failure(loop.error, RETRY)}>
                {loop.data && (
                  <>
                    <dl>
                      <Count label={queueCaption(loop.data.label)} value={loop.data.queued} />
                    </dl>
                    {operator && loop.data.queued > 0 && (
                      <a className="link mt-3 inline-block text-sm" href="/api/v1/learning-loop/export">
                        Download the queued examples
                      </a>
                    )}
                  </>
                )}
              </LoadState>
            </Column>
          </div>
        </Panel>
      </Rise>

      <Rise i={1} className="mt-10">
        <Section title="AI calls" aside={totalText && <span>{totalText}</span>}>
          {/* One sheet. With no title the sheet pads its top, which the header row and the empty state do not want. */}
          <Panel bodyClassName="!pt-0" className="overflow-hidden">
            <LoadState loading={audit.loading && !log} error={log ? null : failure(audit.error, RETRY)}>
              {log && (
                <>
                  {audit.error && (
                    <p className="bg-critical-soft px-5 py-2.5 text-[13px] leading-5 text-critical" role="status">
                      The last refresh failed ({audit.error.replace(/\.$/, "")}). The rows below may be out of date; the page tries again every 20 seconds.
                    </p>
                  )}
                  {log.calls.length === 0 ? <NoCalls llmEnabled={log.llm_enabled} /> : <CallsTable calls={log.calls} />}
                </>
              )}
            </LoadState>
          </Panel>
        </Section>
      </Rise>

      <Rise i={2} className="mt-10 grid items-start gap-4 lg:grid-cols-2">
        <ReadingGroup title="Personal details" summary="Names and phone numbers are masked on the server">
          <p className="max-w-[72ch] text-[15px] leading-6 text-muted">
            Names and phone numbers are masked on the server before a report is stored or sent to a model. Phone numbers are found by pattern, names only
            where the wording marks them, such as a title or "name is". The gateway reports what it masked as well.
          </p>
        </ReadingGroup>
        <ReadingGroup title="About signed receipts" summary="Stored as received, not checked by Afterbell">
          <p className="max-w-[72ch] text-[15px] leading-6 text-muted">
            Prune's documentation describes the signed receipt as an Ed25519 signature that the gateway makes over a fixed set of receipt fields, among
            them the cache result, token counts, the models and a hash of the request, and says it can be checked against the gateway's published public
            key. Afterbell stores the signature and key id as received and does not check them itself.{" "}
            <SourceLink href={RECEIPTS_DOC}>Prune documentation on signed receipts</SourceLink>
          </p>
        </ReadingGroup>
      </Rise>
    </div>
  );
}
