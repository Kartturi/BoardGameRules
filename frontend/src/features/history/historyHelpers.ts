import type { SavedEntryType, SavedUserEntryResponse } from "../../api/types";

export type HistoryFilterType = "all" | SavedEntryType;

export function filterHistoryEntries(
  entries: readonly SavedUserEntryResponse[],
  typeFilter: HistoryFilterType,
  searchQuery: string,
): readonly SavedUserEntryResponse[] {
  const needle = searchQuery.trim().toLowerCase();

  return entries.filter((entry) => {
    if (typeFilter !== "all" && entry.entry_type !== typeFilter) {
      return false;
    }
    if (needle.length === 0) {
      return true;
    }
    return matchesSearchNeedle(entry, needle);
  });
}

export function countEntriesByType(
  entries: readonly SavedUserEntryResponse[],
): Record<HistoryFilterType, number> {
  const counts: Record<HistoryFilterType, number> = {
    all: entries.length,
    full_rules: 0,
    quick_recap: 0,
    qa_answer: 0,
  };

  for (const entry of entries) {
    counts[entry.entry_type] += 1;
  }

  return counts;
}

export function formatEntryTypeLabel(entryType: SavedEntryType): string {
  return ENTRY_TYPE_LABELS[entryType];
}

export function formatHistoryTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return isoString;
  }
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function matchesSearchNeedle(entry: SavedUserEntryResponse, needle: string): boolean {
  return (
    entry.game_title.toLowerCase().includes(needle) ||
    entry.prompt_or_heading.toLowerCase().includes(needle) ||
    entry.content_markdown.toLowerCase().includes(needle)
  );
}

const ENTRY_TYPE_LABELS: Record<SavedEntryType, string> = {
  full_rules: "Full Rules",
  quick_recap: "Quick Recap",
  qa_answer: "Q&A Answer",
};
