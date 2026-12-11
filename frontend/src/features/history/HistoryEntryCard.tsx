import { useCallback, useRef, useState } from "react";
import { Link } from "react-router-dom";

import type { SavedUserEntryResponse, SaveUserEntryBody } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { MarkdownContent } from "../../components/MarkdownContent";
import { SaveEntryButton } from "../../components/SaveEntryButton";
import { SourceBadge } from "../../components/SourceBadge";
import { RuleQaPanel } from "../games/RuleQaPanel";
import { buildQaSavePayload } from "../games/savePayloadHelpers";
import { useRuleQa } from "../games/useRuleQa";
import { formatEntryTypeLabel, formatHistoryTimestamp } from "./historyHelpers";

export interface HistoryEntryCardProps {
  readonly entry: SavedUserEntryResponse;
  readonly onSaveEntry?: (body: SaveUserEntryBody) => Promise<SavedUserEntryResponse>;
  readonly onDeleteEntry?: (entryId: string) => Promise<void>;
}

export function HistoryEntryCard({ entry, onSaveEntry, onDeleteEntry }: HistoryEntryCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isQaOpen, setIsQaOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isDeletingRef = useRef(false);
  const workspaceQaHref = `/games/${encodeURIComponent(entry.game_id)}?tab=qa`;

  const handleDelete = useCallback(async () => {
    if (!onDeleteEntry || isDeletingRef.current) {
      return;
    }
    isDeletingRef.current = true;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await onDeleteEntry(entry.entry_id);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete entry.");
    } finally {
      isDeletingRef.current = false;
      setIsDeleting(false);
    }
  }, [entry.entry_id, onDeleteEntry]);

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
              {formatEntryTypeLabel(entry.entry_type)}
            </span>
            <SourceBadge source={entry.source} isVerified={entry.source !== "ai_generated"} />
            <span className="text-xs text-slate-500">
              {formatHistoryTimestamp(entry.created_at)}
            </span>
          </div>

          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {entry.game_title}
          </p>
          <h2 className="text-base font-bold text-slate-900">{entry.prompt_or_heading}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={isQaOpen}
            onClick={() => setIsQaOpen((previous) => !previous)}
            className="shrink-0 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {isQaOpen ? "Hide Q&A" : "Ask Question"}
          </button>

          <Link
            to={workspaceQaHref}
            className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            Open Q&amp;A
          </Link>

          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((previous) => !previous)}
            className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {isExpanded ? "Collapse" : "View Content"}
          </button>

          {onDeleteEntry ? (
            <button
              type="button"
              disabled={isDeleting}
              aria-label={`Delete ${entry.game_title} ${entry.prompt_or_heading}`}
              onClick={() => void handleDelete()}
              className="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 focus:outline-none focus:ring-2 focus:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </button>
          ) : null}
        </div>
      </div>

      {deleteError ? (
        <p role="alert" className="mt-2 text-xs font-medium text-rose-700">
          {deleteError}
        </p>
      ) : null}

      {isExpanded ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <MarkdownContent content={entry.content_markdown} />
        </div>
      ) : null}

      {isQaOpen ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <InlineHistoryQa gameTitle={entry.game_title} onSaveEntry={onSaveEntry} />
        </div>
      ) : null}
    </article>
  );
}

interface InlineHistoryQaProps {
  readonly gameTitle: string;
  readonly onSaveEntry?: (body: SaveUserEntryBody) => Promise<SavedUserEntryResponse>;
}

function InlineHistoryQa({ gameTitle, onSaveEntry }: InlineHistoryQaProps) {
  const { apiClient } = useAuth();
  const ruleQa = useRuleQa(apiClient, gameTitle);

  const handleSave = useCallback(
    (body: SaveUserEntryBody) => {
      if (!onSaveEntry) {
        return Promise.reject(new Error("Saving is unavailable."));
      }
      return onSaveEntry(body);
    },
    [onSaveEntry],
  );

  return (
    <RuleQaPanel
      gameTitle={gameTitle}
      entries={ruleQa.entries}
      isSubmitting={ruleQa.isSubmitting}
      error={ruleQa.error}
      onAsk={ruleQa.askQuestion}
      compact
      renderAnswerAction={
        onSaveEntry
          ? (answer) => (
              <SaveEntryButton
                payload={buildQaSavePayload(gameTitle, answer)}
                onSave={handleSave}
              />
            )
          : undefined
      }
    />
  );
}
