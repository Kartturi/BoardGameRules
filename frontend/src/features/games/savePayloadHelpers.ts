import type {
  GameManualResponse,
  QuickRecapResponse,
  RuleAnswerResponse,
  RuleSectionResponse,
  SaveUserEntryBody,
} from "../../api/types";

export const MAX_HEADING_LENGTH = 500;
export const MAX_CONTENT_MARKDOWN_LENGTH = 100_000;
export const TRUNCATION_NOTICE =
  "\n\n---\n*[Content truncated to fit the 100,000-character saved entry limit.]*";

export function truncateHeading(text: string, maxLength = MAX_HEADING_LENGTH): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength - 3).trimEnd()}...`;
}

export function truncateMarkdown(
  markdown: string,
  maxLength = MAX_CONTENT_MARKDOWN_LENGTH,
): string {
  const trimmed = markdown.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  const budget = Math.max(0, maxLength - TRUNCATION_NOTICE.length);
  return `${trimmed.slice(0, budget).trimEnd()}${TRUNCATION_NOTICE}`;
}

export function buildFullRulesMarkdown(
  manual: GameManualResponse,
  sections: readonly RuleSectionResponse[],
): string | null {
  const trimmedSummary = manual.summary_markdown.trim();
  if (trimmedSummary.length > 0) {
    return truncateMarkdown(trimmedSummary);
  }

  if (sections.length === 0) {
    return null;
  }

  const assembled = sections.map(formatSectionAsMarkdown).join("\n\n");
  return assembled.trim().length > 0 ? truncateMarkdown(assembled) : null;
}

export function buildFullRulesSavePayload(
  manual: GameManualResponse,
  sections: readonly RuleSectionResponse[],
): SaveUserEntryBody | null {
  const contentMarkdown = buildFullRulesMarkdown(manual, sections);
  if (contentMarkdown === null) {
    return null;
  }

  return {
    game_title: manual.game_title.trim(),
    entry_type: "full_rules",
    prompt_or_heading: truncateHeading(`${manual.game_title} — Full Rules (${manual.edition})`),
    content_markdown: contentMarkdown,
    source: manual.source,
  };
}

// CONCEPT: [System Design] Provenance-Preserving Save Payloads
// Backend SaveUserEntryBody enforces 500-char headings and 100k-char markdown limits.
// Building payloads through pure helpers truncates long inputs safely and ensures
// ungrounded AI recaps are tagged "ai_generated" rather than mislabeled as "manual_pdf".
export function buildRecapSavePayload(
  manual: GameManualResponse,
  recap: QuickRecapResponse,
): SaveUserEntryBody {
  const content = recap.markdown.trim().length > 0 ? recap.markdown : recap.goal;

  return {
    game_title: manual.game_title.trim(),
    entry_type: "quick_recap",
    prompt_or_heading: truncateHeading(`${manual.game_title} — Quick Recap`),
    content_markdown: truncateMarkdown(content),
    source: recap.is_grounded ? manual.source : "ai_generated",
  };
}

export function buildQaSavePayload(
  gameTitle: string,
  answer: RuleAnswerResponse,
): SaveUserEntryBody {
  return {
    game_title: gameTitle.trim(),
    entry_type: "qa_answer",
    prompt_or_heading: truncateHeading(answer.question),
    content_markdown: truncateMarkdown(answer.answer_markdown),
    source: answer.source,
  };
}

function formatSectionAsMarkdown(section: RuleSectionResponse): string {
  const title = section.section_title?.trim() || "Section";
  const pageSuffix = section.page_number !== null ? ` (Page ${section.page_number})` : "";
  return `## ${title}${pageSuffix}\n\n${section.text.trim()}`;
}
