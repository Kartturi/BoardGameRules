import { describe, expect, it } from "vitest";

import type { SavedUserEntryResponse } from "../../api/types";
import { countEntriesByType, filterHistoryEntries, formatEntryTypeLabel } from "./historyHelpers";

describe("historyHelpers", () => {
  it("should_filter_saved_entries_by_entry_type_and_search_query", () => {
    const entries: readonly SavedUserEntryResponse[] = [
      createEntry({
        entry_id: "e-1",
        game_title: "Catan",
        entry_type: "full_rules",
        prompt_or_heading: "Catan — Full Rules",
        content_markdown: "Collect wood and brick.",
      }),
      createEntry({
        entry_id: "e-2",
        game_title: "Catan",
        entry_type: "quick_recap",
        prompt_or_heading: "Catan — Quick Recap",
        content_markdown: "Reach 10 victory points.",
      }),
      createEntry({
        entry_id: "e-3",
        game_title: "Wingspan",
        entry_type: "qa_answer",
        prompt_or_heading: "How do eggs score?",
        content_markdown: "1 point per egg on bird cards.",
      }),
    ];

    expect(filterHistoryEntries(entries, "all", "")).toHaveLength(3);
    expect(filterHistoryEntries(entries, "quick_recap", "")).toEqual([entries[1]]);
    expect(filterHistoryEntries(entries, "all", "victory points")).toEqual([entries[1]]);
    expect(filterHistoryEntries(entries, "qa_answer", "eggs")).toEqual([entries[2]]);
    expect(filterHistoryEntries(entries, "full_rules", "wingspan")).toEqual([]);
  });

  it("should_count_entries_by_type_and_format_labels", () => {
    const entries: readonly SavedUserEntryResponse[] = [
      createEntry({ entry_id: "1", entry_type: "full_rules" }),
      createEntry({ entry_id: "2", entry_type: "qa_answer" }),
      createEntry({ entry_id: "3", entry_type: "qa_answer" }),
    ];

    expect(countEntriesByType(entries)).toEqual({
      all: 3,
      full_rules: 1,
      quick_recap: 0,
      qa_answer: 2,
    });
    expect(formatEntryTypeLabel("full_rules")).toBe("Full Rules");
    expect(formatEntryTypeLabel("quick_recap")).toBe("Quick Recap");
    expect(formatEntryTypeLabel("qa_answer")).toBe("Q&A Answer");
  });
});

function createEntry(overrides: Partial<SavedUserEntryResponse> = {}): SavedUserEntryResponse {
  return {
    entry_id: "e-default",
    game_id: "catan",
    game_title: "Catan",
    entry_type: "full_rules",
    prompt_or_heading: "Catan — Full Rules",
    content_markdown: "Rules text.",
    source: "manual_pdf",
    created_at: "2026-01-15T12:00:00Z",
    ...overrides,
  };
}
