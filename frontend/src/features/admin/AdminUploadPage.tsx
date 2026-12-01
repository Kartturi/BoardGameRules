import { useCallback, useEffect, useState } from "react";

import { listPendingUploads } from "../../api/adminApi";
import { formatErrorMessage, isAbortError } from "../../api/client";
import type { PendingPdfResponse } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { PdfUploadForm } from "./PdfUploadForm";
import { PendingQueueTable } from "./PendingQueueTable";

export function AdminUploadPage() {
  const { apiClient } = useAuth();
  const [items, setItems] = useState<readonly PendingPdfResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshAttempt, setRefreshAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    void listPendingUploads(apiClient, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setItems(response.items);
        }
      })
      .catch((loadError: unknown) => {
        if (!controller.signal.aborted && !isAbortError(loadError)) {
          setError(formatErrorMessage(loadError, "Unable to load pending PDF uploads."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [apiClient, refreshAttempt]);

  const refreshQueue = useCallback(() => {
    setRefreshAttempt((count) => count + 1);
  }, []);

  const handleUploaded = useCallback((pending: PendingPdfResponse) => {
    setItems((previous) => {
      const withoutDuplicate = previous.filter((item) => item.pending_id !== pending.pending_id);
      return [pending, ...withoutDuplicate];
    });
    setRefreshAttempt((count) => count + 1);
  }, []);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Admin PDF Upload</h1>
        <p className="text-sm text-slate-600">
          Upload official board game rulebook PDFs and monitor the ingestion queue.
        </p>
      </header>

      <PdfUploadForm onUploaded={handleUploaded} />

      <PendingQueueTable
        items={items}
        isLoading={isLoading}
        error={error}
        onRefresh={refreshQueue}
      />
    </div>
  );
}
