import { useState } from "react";

import type { SavedUserEntryResponse } from "../../api/types";
import { MarkdownContent } from "../../components/MarkdownContent";
import { SourceBadge } from "../../components/SourceBadge";
import { formatEntryTypeLabel, formatHistoryTimestamp } from "./historyHelpers";

export interface HistoryEntryCardProps {
  readonly entry: SavedUserEntryResponse;
}

export function HistoryEntryCard({ entry }: HistoryEntryCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);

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

        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((previous) => !previous)}
          className="shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          {isExpanded ? "Collapse" : "View Content"}
        </button>
      </div>

      {isExpanded ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <MarkdownContent content={entry.content_markdown} />
        </div>
      ) : null}
    </article>
  );
}
