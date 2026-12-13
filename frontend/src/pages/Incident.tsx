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
      {/* Pulled left by its own padding, so the arrow lines up with the edge of the instrument below. */}
      <Link to="/command" className="btn btn-ghost btn-sm -ml-3 mb-3 no-underline">
        <ArrowLeft size={16} aria-hidden /> Command view
      </Link>
      {/* An action can fail far down the page (a task, the recall list, closing), so the message stays in view under the
          bar, on a strip of paper so the page does not show through above it. */}
      {actionError && (
        <div className="sticky top-16 z-20 bg-paper pb-3 pt-2">
          <div className="rounded-[10px] bg-critical-soft px-4 py-3 text-sm text-critical" role="alert">
            {actionError}
          </div>
        </div>
      )}
      <LoadState loading={state.loading && !state.data} error={state.data ? null : state.error}>
        {state.data && <IncidentView data={state.data} actions={actions} />}
      </LoadState>
    </div>
  );
}
