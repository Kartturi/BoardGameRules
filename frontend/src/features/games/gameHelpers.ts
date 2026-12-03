import type { GameManualResponse, ManualSource, RuleSectionResponse } from "../../api/types";

export const CATALOG_PAGE_SIZE = 24;
export const SEARCH_DEBOUNCE_MS = 250;
export const MAX_GAME_TITLE_LENGTH = 200;
export const VISIBLE_SECTIONS_STEP = 25;

export interface GameRouteState {
  readonly resolvedManual?: GameManualResponse;
  readonly fromCache?: boolean;
}

export function toSafeHttpUrl(candidate: string | null | undefined): string | null {
  if (!candidate) {
    return null;
  }
  const trimmed = candidate.trim();
  if (trimmed.length === 0) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

const SAFE_COVER_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/;

export function isSafeHttpUrl(candidate: string | null | undefined): boolean {
  return toSafeHttpUrl(candidate) !== null;
}

export function toSafeCoverImageDataUrl(candidate: string | null | undefined): string | null {
  if (!candidate) {
    return null;
  }
  const trimmed = candidate.trim();
  return SAFE_COVER_DATA_URL_PATTERN.test(trimmed) ? trimmed : null;
}

export function filterRuleSections(
  sections: readonly RuleSectionResponse[],
  query: string,
): readonly RuleSectionResponse[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return sections;
  }

  return sections.filter((section) => matchesSectionQuery(section, needle));
}

export function getVisibleSections(
  sections: readonly RuleSectionResponse[],
  visibleCount: number,
): readonly RuleSectionResponse[] {
  if (visibleCount <= 0) {
    return [];
  }
  return sections.slice(0, visibleCount);
}

export function countRemainingSections(totalCount: number, visibleCount: number): number {
  return Math.max(0, totalCount - visibleCount);
}

export function hasMoreCatalogGames(loadedCount: number, totalCount: number): boolean {
  return loadedCount < totalCount;
}

export function formatSourceLabel(source: ManualSource, isVerified: boolean): string {
  const baseLabel = SOURCE_LABELS[source];
  if (source === "ai_generated") {
    return isVerified ? "AI-Generated" : baseLabel;
  }
  return isVerified ? baseLabel : `${baseLabel} · Unverified`;
}

export function isEphemeralAiFallback(manual: GameManualResponse, fromCache?: boolean): boolean {
  return manual.source === "ai_generated" && !manual.is_verified && !fromCache;
}

function matchesSectionQuery(section: RuleSectionResponse, needle: string): boolean {
  if (section.section_title?.toLowerCase().includes(needle)) {
    return true;
  }
  if (section.text.toLowerCase().includes(needle)) {
    return true;
  }
  if (section.page_number !== null) {
    const pageLabel = `page ${section.page_number}`;
    return pageLabel.includes(needle);
  }
  return false;
}

const SOURCE_LABELS: Record<ManualSource, string> = {
  manual_pdf: "Official PDF",
  internet_api: "Web Rulebook",
  ai_generated: "AI-Generated · Unverified",
};
