import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { DataBadge, ModeChip, SourceLink } from "../components/Badges";
import { LoadState, PageHeader, Panel } from "../components/Panel";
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

/** A value the call did not carry, or carried as empty. Quiet, but always a word. */
function Quiet({ children }: { children: ReactNode }) {
  return <span className="text-muted">{children}</span>;
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-[3px] bg-navy-50 px-1 py-px font-mono text-[12px] text-navy">{children}</code>;
}

function CallRow({ call }: { call: AiCall }) {
  const local = call.local_redactions.filter((r) => r.count > 0);
  const gateway = call.gateway_fields_masked;
  const signature = call.receipt_signature;
  return (
    <tr className="border-b border-line align-top last:border-0">
      <td className="tabular whitespace-nowrap py-2.5 pl-4 pr-3 text-ink">{formatIst(call.at)}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-ink">
        {purposeLabel(call.purpose)}
        {call.signal_id && <span className="block text-xs text-muted">Report {call.signal_id}</span>}
      </td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-ink">{call.model_requested ?? <Quiet>Not set</Quiet>}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-ink">{call.model_answered ?? <Quiet>Not reported</Quiet>}</td>
      <td className="whitespace-nowrap py-2.5 pr-3 text-ink">{call.cache_hit === null ? <Quiet>Not reported</Quiet> : call.cache_hit ? "Hit" : "Miss"}</td>
      <td className="min-w-[7.5rem] py-2.5 pr-3 text-ink">
        {local.length > 0 ? local.map((r) => `${r.count} ${r.kind}`).join(", ") : <Quiet>Nothing</Quiet>}
      </td>
      <td className="min-w-[7.5rem] py-2.5 pr-3 text-ink">
        {gateway === null ? <Quiet>Not reported</Quiet> : gateway.length > 0 ? gateway.join(", ") : <Quiet>Nothing</Quiet>}
      </td>
      <td className="whitespace-nowrap py-2.5 pr-3">
        {signature ? (
          <>
            <span className="font-mono text-xs text-ink" title={signature}>
              {signature.length > 16 ? `${signature.slice(0, 16)}…` : signature}
            </span>
            {call.receipt_signing_key_id && <span className="block text-xs text-muted">{call.receipt_signing_key_id}</span>}
          </>
        ) : (
          <Quiet>None</Quiet>
        )}
      </td>
      <td className="py-2.5 pr-4">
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

function CallsTable({ calls }: { calls: AiCall[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-left text-[13px]">
        <caption className="sr-only">AI calls, newest first</caption>
        <thead className="text-xs text-muted">
          <tr className="border-b border-line align-bottom">
            <th scope="col" className="py-2 pl-4 pr-3 font-medium">Time</th>
            <th scope="col" className="py-2 pr-3 font-medium">Purpose</th>
            <th scope="col" className="py-2 pr-3 font-medium">Model asked for</th>
            <th scope="col" className="py-2 pr-3 font-medium">Model that answered</th>
            <th scope="col" className="py-2 pr-3 font-medium">Cache</th>
            <th scope="col" className="py-2 pr-3 font-medium">Masked locally</th>
            <th scope="col" className="py-2 pr-3 font-medium">Masked by gateway</th>
            <th scope="col" className="py-2 pr-3 font-medium">Signed receipt</th>
            <th scope="col" className="py-2 pr-4 font-medium">Result</th>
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

function NoCalls({ llmEnabled }: { llmEnabled: boolean }) {
  if (llmEnabled) {
    return (
      <div className="space-y-1.5 px-4 py-5 text-sm text-ink">
        <p>
          No AI calls have been made yet. Submitting a report from{" "}
          <Link className="link" to="/report">
            Report intake
          </Link>{" "}
          will create one.
        </p>
        <p className="text-[13px] text-muted">
          Submitting needs operator sign-in; the dry run uses the rule-based reader and makes no AI call. This list checks for new calls every 20
          seconds.
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5 px-4 py-5 text-sm text-ink">
      <p>
        No AI calls have been made, because the report reader is in rule-based mode. It reads reports with keyword rules and makes no AI calls.
      </p>
      <p className="text-[13px] text-muted">
        Setting <Code>PRUNE_API_KEY</Code> and <Code>LLM_MODEL</Code> on the server turns on the gateway.
      </p>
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
      <PageHeader title="Audit" lead="Every AI call Sanket makes is listed here with what the gateway reported about it." />

      <div className="grid gap-5 md:grid-cols-3">
        <Panel title="Report reader">
          <LoadState loading={meta.loading && !meta.data} error={meta.data ? null : failure(meta.error, "The page tries again every minute.")}>
            {extraction && (
              <div className="space-y-1.5">
                <ModeChip tone={extraction.mode === "llm" ? "live" : "plain"}>{extraction.label}</ModeChip>
                <p className="text-[13px] text-ink">
                  {extraction.model ? (
                    <>
                      Model asked for: <span className="font-medium">{extraction.model}</span>
                    </>
                  ) : (
                    "No model is used: reports are read with keyword rules."
                  )}
                </p>
              </div>
            )}
          </LoadState>
          <LoadState loading={audit.loading && !log} error={log ? null : failure(audit.error, RETRY)}>
            {log && (
              <div className="mt-3 border-t border-line pt-3">
                <p className="text-xs text-muted">Stored reports</p>
                <dl className="mt-1 grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-[13px] text-ink">Read by rules</dt>
                    <dd className="tabular font-display text-2xl font-semibold text-navy">{byRules}</dd>
                  </div>
                  <div>
                    <dt className="text-[13px] text-ink">Read by the LLM</dt>
                    <dd className="tabular font-display text-2xl font-semibold text-navy">{byLlm}</dd>
                  </div>
                </dl>
                <p className="mt-2 text-xs text-muted">
                  <DataBadge simulated className="mr-1.5 align-middle" />
                  Every stored report is a test report.
                </p>
              </div>
            )}
          </LoadState>
        </Panel>

        <Panel title="Personal details">
          <p className="text-[13px] leading-relaxed text-ink">
            Names and phone numbers are masked on the server before a report is stored or sent to a model. Phone numbers are found by pattern, names
            only where the wording marks them, such as a title or "name is". The gateway reports what it masked as well.
          </p>
        </Panel>

        <Panel title="Learning loop">
          <LoadState loading={loop.loading && !loop.data} error={loop.data ? null : failure(loop.error, RETRY)}>
            {loop.data && (
              <>
                <p className="text-sm font-medium text-ink">{loop.data.label}</p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{loop.data.note}</p>
                {operator && loop.data.queued > 0 && (
                  <a className="link mt-2 inline-block text-[13px]" href="/api/v1/learning-loop/export">
                    Download the queued examples
                  </a>
                )}
              </>
            )}
          </LoadState>
        </Panel>
      </div>

      <Panel title="AI calls" aside={totalText && <span>{totalText}</span>} className="mt-5" bodyClassName="">
        <LoadState loading={audit.loading && !log} error={log ? null : failure(audit.error, RETRY)}>
          {log && (
            <>
              {audit.error && (
                <p className="border-b border-line bg-critical-soft px-4 py-2 text-xs text-critical" role="status">
                  The last refresh failed ({audit.error.replace(/\.$/, "")}). The rows below may be out of date; the page tries again every 20 seconds.
                </p>
              )}
              {log.calls.length === 0 ? <NoCalls llmEnabled={log.llm_enabled} /> : <CallsTable calls={log.calls} />}
            </>
          )}
        </LoadState>
      </Panel>

      <p className="mt-4 max-w-3xl text-[13px] leading-relaxed text-muted">
        Prune's documentation describes the signed receipt as an Ed25519 signature that the gateway makes over a fixed set of receipt fields, among
        them the cache result, token counts, the models and a hash of the request, and says it can be checked against the gateway's published public
        key. Sanket stores the signature and key id as received and does not check them itself.{" "}
        <SourceLink href={RECEIPTS_DOC}>Prune documentation on signed receipts</SourceLink>
      </p>
    </div>
  );
}
