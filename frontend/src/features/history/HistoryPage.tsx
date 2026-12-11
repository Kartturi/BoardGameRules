import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { formatErrorMessage, isAbortError } from "../../api/client";
import { deleteHistoryEntry, listHistory, saveHistoryEntry } from "../../api/historyApi";
import type { SavedUserEntryResponse, SaveUserEntryBody } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { HistoryEntryCard } from "./HistoryEntryCard";
import { countEntriesByType, filterHistoryEntries, type HistoryFilterType } from "./historyHelpers";

export function HistoryPage() {
  const { apiClient } = useAuth();
  const [entries, setEntries] = useState<readonly SavedUserEntryResponse[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<HistoryFilterType>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [reloadAttempt, setReloadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    void listHistory(apiClient, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setEntries(response.entries);
        }
      })
      .catch((loadError: unknown) => {
        if (!controller.signal.aborted && !isAbortError(loadError)) {
          setError(formatErrorMessage(loadError, "Unable to load saved history."));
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
  }, [apiClient, reloadAttempt]);

  const retryLoad = useCallback(() => {
    setReloadAttempt((count) => count + 1);
  }, []);

  const handleSaveEntry = useCallback(
    async (body: SaveUserEntryBody): Promise<SavedUserEntryResponse> => {
      const saved = await saveHistoryEntry(apiClient, body);
      setEntries((previous) => [
        saved,
        ...previous.filter((existing) => existing.entry_id !== saved.entry_id),
      ]);
      return saved;
    },
    [apiClient],
  );

  const handleDeleteEntry = useCallback(
    async (entryId: string): Promise<void> => {
      await deleteHistoryEntry(apiClient, entryId);
      setEntries((previous) => previous.filter((existing) => existing.entry_id !== entryId));
    },
    [apiClient],
  );

  const counts = useMemo(() => countEntriesByType(entries), [entries]);
  const filteredEntries = useMemo(
    () => filterHistoryEntries(entries, typeFilter, searchQuery),
    [entries, typeFilter, searchQuery],
  );

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Saved History</h1>
        <p className="text-sm text-slate-600">
          Review your saved full rules, Quick Recaps, and rulebook Q&amp;A answers.
        </p>
      </header>

      <HistoryBody
        entries={entries}
        filteredEntries={filteredEntries}
        counts={counts}
        typeFilter={typeFilter}
        searchQuery={searchQuery}
        isLoading={isLoading}
        error={error}
        onTypeFilterChange={setTypeFilter}
        onSearchChange={setSearchQuery}
        onRetry={retryLoad}
        onSaveEntry={handleSaveEntry}
        onDeleteEntry={handleDeleteEntry}
      />
    </div>
  );
}

interface HistoryBodyProps {
  readonly entries: readonly SavedUserEntryResponse[];
  readonly filteredEntries: readonly SavedUserEntryResponse[];
  readonly counts: Record<HistoryFilterType, number>;
  readonly typeFilter: HistoryFilterType;
  readonly searchQuery: string;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onTypeFilterChange: (nextFilter: HistoryFilterType) => void;
  readonly onSearchChange: (nextQuery: string) => void;
  readonly onRetry: () => void;
  readonly onSaveEntry: (body: SaveUserEntryBody) => Promise<SavedUserEntryResponse>;
  readonly onDeleteEntry: (entryId: string) => Promise<void>;
}

function HistoryBody({
  entries,
  filteredEntries,
  counts,
  typeFilter,
  searchQuery,
  isLoading,
  error,
  onTypeFilterChange,
  onSearchChange,
  onRetry,
  onSaveEntry,
  onDeleteEntry,
}: HistoryBodyProps) {
  if (isLoading) {
    return <LoadingSpinner label="Loading saved history..." />;
  }

  if (error) {
    return <ErrorBanner title="Failed to load saved history" message={error} onRetry={onRetry} />;
  }

  if (entries.length === 0) {
    return (
      <div className="space-y-4 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="text-sm text-slate-600">
          You have not saved any rules, Quick Recaps, or Q&amp;A answers yet.
        </p>
        <div>
          <Link
            to="/games"
            className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700"
          >
            Browse Games
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="group"
          aria-label="Filter saved entries by type"
          className="flex flex-wrap gap-2"
        >
          {FILTER_CHIPS.map((chip) => {
            const isSelected = typeFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onTypeFilterChange(chip.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  isSelected
                    ? "border-indigo-600 bg-indigo-600 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                    isSelected ? "bg-indigo-500 text-white" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {counts[chip.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="w-full lg:w-72">
          <label htmlFor="history-search-input" className="sr-only">
            Search saved history
          </label>
          <input
            id="history-search-input"
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search saved rules, recaps, and answers..."
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
          />
        </div>
      </div>

      {filteredEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          No saved entries matched your current filter.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredEntries.map((entry) => (
            <HistoryEntryCard
              key={entry.entry_id}
              entry={entry}
              onSaveEntry={onSaveEntry}
              onDeleteEntry={onDeleteEntry}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const FILTER_CHIPS: readonly { readonly id: HistoryFilterType; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "full_rules", label: "Full Rules" },
  { id: "quick_recap", label: "Quick Recaps" },
  { id: "qa_answer", label: "Q&A Answers" },
];
