import { describe, expect, it } from "vitest";

import type { RuleSectionResponse } from "../../api/types";
import { buildSectionMap, formatCitationLabel, resolveCitedSections } from "./citationHelpers";

describe("citationHelpers", () => {
  it("should_resolve_cited_chunk_ids_to_human_readable_page_and_section_labels", () => {
    const sections: readonly RuleSectionResponse[] = [
      {
        chunk_id: "chunk-setup",
        page_number: 4,
        section_title: "Combat Phase",
        text: "Roll two dice to resolve combat.",
      },
      {
        chunk_id: "chunk-page-only",
        page_number: 9,
        section_title: null,
        text: "End of round cleanup.",
      },
      {
        chunk_id: "chunk-title-only",
        page_number: null,
        section_title: "Appendix",
        text: "Scoring tie-breaker rules.",
      },
    ];
    const sectionMap = buildSectionMap(sections);

    const resolved = resolveCitedSections(
      ["chunk-setup", "chunk-page-only", "chunk-title-only"],
      sectionMap,
    );

    expect(resolved).toEqual([
      {
        chunkId: "chunk-setup",
        label: "Page 4 — Combat Phase",
        pageNumber: 4,
        sectionTitle: "Combat Phase",
        text: "Roll two dice to resolve combat.",
      },
      {
        chunkId: "chunk-page-only",
        label: "Page 9",
        pageNumber: 9,
        sectionTitle: null,
        text: "End of round cleanup.",
      },
      {
        chunkId: "chunk-title-only",
        label: "Section: Appendix",
        pageNumber: null,
        sectionTitle: "Appendix",
        text: "Scoring tie-breaker rules.",
      },
    ]);
  });

  it("should_fallback_gracefully_when_cited_chunk_id_is_missing_from_sections", () => {
    const sectionMap = buildSectionMap([]);

    const resolved = resolveCitedSections(["unknown-chunk-1", "unknown-chunk-2"], sectionMap);

    expect(resolved).toEqual([
      {
        chunkId: "unknown-chunk-1",
        label: "Rule Excerpt #1",
        pageNumber: null,
        sectionTitle: null,
        text: null,
      },
      {
        chunkId: "unknown-chunk-2",
        label: "Rule Excerpt #2",
        pageNumber: null,
        sectionTitle: null,
        text: null,
      },
    ]);
    expect(formatCitationLabel(null, "  ", 3)).toBe("Rule Excerpt #3");
  });
});
