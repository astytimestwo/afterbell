import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { IncidentView, type IncidentActions } from "../components/IncidentView";
import { LoadState } from "../components/Panel";
import { ApiError, apiPost, useApi } from "../lib/api";
import { syncServerTime } from "../lib/clock";
import { useSession } from "../lib/session";
import type { IncidentDetail } from "../lib/types";

export default function IncidentPage() {
  const { id } = useParams();
  const { operator } = useSession();
  const state = useApi<IncidentDetail>(id ? `/incidents/${id}` : null, 10000);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  if (state.data?.now) syncServerTime(state.data.now);

  const run = async (path: string, body?: unknown) => {
    setBusy(true);
    setActionError(null);
    try {
      state.setData(await apiPost<IncidentDetail>(path, body));
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The action did not go through.");
    } finally {
      setBusy(false);
    }
  };

  const base = `/incidents/${id}`;
  const actions: IncidentActions | undefined = operator
    ? {
        busy,
        onTask: (taskId, done) => void run(`${base}/tasks/${taskId}`, { done }),
        onAddRecall: (count) => void run(`${base}/recall`, { count }),
        onRecallStatus: (personId, status) => void run(`${base}/recall/${personId}`, { contact_status: status }),
        onDraftAlert: () => void run(`${base}/alerts`, {}),
        onApproveAlert: (alertId) => void run(`/alerts/${alertId}/approve`),
        onClose: (confirmedCause) => void run(`${base}/close`, { confirmed_cause: confirmedCause }),
      }
    : undefined;

  return (
    <div>
      <Link to="/" className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted no-underline hover:text-navy">
        <ArrowLeft size={15} aria-hidden /> Command view
      </Link>
      {actionError && (
        <div className="mb-3 rounded-md border border-critical bg-critical-soft px-4 py-2.5 text-sm text-critical" role="alert">
          {actionError}
        </div>
      )}
      <LoadState loading={state.loading && !state.data} error={state.data ? null : state.error}>
        {state.data && <IncidentView data={state.data} actions={actions} />}
      </LoadState>
    </div>
  );
}
