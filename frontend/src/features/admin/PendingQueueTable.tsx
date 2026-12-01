import type { PendingPdfResponse, PendingPdfStatus } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";

export interface PendingQueueTableProps {
  readonly items: readonly PendingPdfResponse[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onRefresh: () => void;
}

export function PendingQueueTable({ items, isLoading, error, onRefresh }: PendingQueueTableProps) {
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Pending Ingestion Queue</h2>
          <p className="text-xs text-slate-500">
            Track uploaded PDFs waiting for or undergoing batch vector ingestion.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isLoading ? "Refreshing..." : "Refresh Queue"}
        </button>
      </div>

      {isLoading && items.length === 0 ? <LoadingSpinner label="Loading upload queue..." /> : null}

      {error ? (
        <ErrorBanner title="Failed to load upload queue" message={error} onRetry={onRefresh} />
      ) : null}

      {!isLoading && !error && items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
          No pending PDF uploads in the queue.
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Game Title</th>
                <th className="px-4 py-3 font-semibold">Edition</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Queued</th>
                <th className="px-4 py-3 font-semibold">Processed</th>
                <th className="px-4 py-3 font-semibold">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {items.map((item) => (
                <tr key={item.pending_id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">{item.game_title}</td>
                  <td className="px-4 py-3 text-slate-600">{item.edition}</td>
                  <td className="px-4 py-3">
                    <QueueStatusPill status={item.status} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatQueueDate(item.created_at)}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {item.processed_at ? formatQueueDate(item.processed_at) : "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {item.error_message ? (
                      <span className="font-medium text-red-700">{item.error_message}</span>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-500">{item.file_key}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function QueueStatusPill({ status }: { readonly status: PendingPdfStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${STATUS_PILL_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

function formatQueueDate(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  return parsed.toLocaleString();
}

const STATUS_PILL_STYLES: Record<PendingPdfStatus, string> = {
  pending: "border-amber-200 bg-amber-50 text-amber-800",
  processing: "border-sky-200 bg-sky-50 text-sky-800",
  completed: "border-emerald-200 bg-emerald-50 text-emerald-800",
  failed: "border-red-200 bg-red-50 text-red-800",
};
