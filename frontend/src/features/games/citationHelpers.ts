import type { RuleCitationResponse, RuleSectionResponse } from "../../api/types";

export interface ResolvedCitation {
  readonly chunkId: string;
  readonly label: string;
  readonly pageNumber: number | null;
  readonly sectionTitle: string | null;
  readonly text: string | null;
}

export function buildSectionMap(
  sections: readonly RuleSectionResponse[],
): ReadonlyMap<string, RuleSectionResponse> {
  return new Map(sections.map((section) => [section.chunk_id, section]));
}

// CONCEPT: [AI Engineering] Human-Readable Citation Resolution
// Vector databases and LLM responses reference rulebook chunks by internal IDs (e.g., chunk-0042).
// Cross-referencing those IDs against the loaded rule sections lets the UI show players real page
// numbers, section headings, and verifiable quotes instead of opaque machine identifiers.
export function resolveCitedSections(
  citedChunkIds: readonly string[],
  sectionMap: ReadonlyMap<string, RuleSectionResponse>,
): readonly ResolvedCitation[] {
  return citedChunkIds.map((chunkId, index) => {
    const matchedSection = sectionMap.get(chunkId);
    const pageNumber = matchedSection?.page_number ?? null;
    const sectionTitle = matchedSection?.section_title ?? null;

    return {
      chunkId,
      label: formatCitationLabel(pageNumber, sectionTitle, index + 1),
      pageNumber,
      sectionTitle,
      text: matchedSection?.text ?? null,
    };
  });
}

export function formatCitationLabel(
  pageNumber: number | null,
  sectionTitle: string | null,
  fallbackIndex: number,
): string {
  const cleanTitle = sectionTitle?.trim() ?? "";

  if (pageNumber !== null && cleanTitle.length > 0) {
    return `Page ${pageNumber} — ${cleanTitle}`;
  }
  if (pageNumber !== null) {
    return `Page ${pageNumber}`;
  }
  if (cleanTitle.length > 0) {
    return `Section: ${cleanTitle}`;
  }
  return `Rule Excerpt #${fallbackIndex}`;
}

export function toCitationDisplay(citation: RuleCitationResponse, index: number): ResolvedCitation {
  return {
    chunkId: citation.chunk_id,
    label: formatCitationLabel(citation.page_number, citation.section_title, index + 1),
    pageNumber: citation.page_number,
    sectionTitle: citation.section_title,
    text: citation.text,
  };
}
