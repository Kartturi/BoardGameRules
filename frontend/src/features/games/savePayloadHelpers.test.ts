import { describe, expect, it } from "vitest";

import type {
  GameManualResponse,
  QuickRecapResponse,
  RuleAnswerResponse,
  RuleSectionResponse,
} from "../../api/types";
import {
  buildFullRulesSavePayload,
  buildQaSavePayload,
  buildRecapSavePayload,
  MAX_CONTENT_MARKDOWN_LENGTH,
  MAX_HEADING_LENGTH,
  TRUNCATION_NOTICE,
} from "./savePayloadHelpers";

describe("savePayloadHelpers", () => {
  it("should_use_summary_markdown_when_non_empty_for_full_rules_save", () => {
    const manual = createManual({
      game_title: "Catan",
      edition: "5th Edition",
      summary_markdown: "  # Summary\nBuild settlements.  ",
      source: "internet_api",
    });

    const payload = buildFullRulesSavePayload(manual, []);

    expect(payload).toEqual({
      game_title: "Catan",
      entry_type: "full_rules",
      prompt_or_heading: "Catan — Full Rules (5th Edition)",
      content_markdown: "# Summary\nBuild settlements.",
      source: "internet_api",
    });
  });

  it("should_assemble_and_truncate_sections_within_100k_chars_when_summary_is_empty", () => {
    const manual = createManual({ summary_markdown: "   ", source: "manual_pdf" });
    const hugeSectionText = "A".repeat(MAX_CONTENT_MARKDOWN_LENGTH + 500);
    const sections: readonly RuleSectionResponse[] = [
      {
        chunk_id: "c-1",
        page_number: 2,
        section_title: "Setup",
        text: hugeSectionText,
      },
    ];

    const payload = buildFullRulesSavePayload(manual, sections);

    expect(payload).not.toBeNull();
    if (!payload) {
      throw new Error("Expected full rules save payload.");
    }
    expect(payload.content_markdown.length).toBeLessThanOrEqual(MAX_CONTENT_MARKDOWN_LENGTH);
    expect(payload.content_markdown.startsWith("## Setup (Page 2)")).toBe(true);
    expect(payload.content_markdown.endsWith(TRUNCATION_NOTICE)).toBe(true);
  });

  it("should_return_null_full_rules_payload_when_manual_has_no_summary_or_sections", () => {
    const manual = createManual({ summary_markdown: "   " });

    expect(buildFullRulesSavePayload(manual, [])).toBeNull();
  });

  it("should_label_ungrounded_quick_recap_as_ai_generated_source", () => {
    const manual = createManual({ source: "manual_pdf" });
    const ungroundedRecap: QuickRecapResponse = {
      game_title: "Catan",
      goal: "Reach 10 points.",
      setup_highlights: [],
      turn_summary: [],
      key_rules_to_remember: [],
      is_grounded: false,
      cited_chunk_ids: [],
      markdown: "# Quick Recap",
    };

    const ungroundedPayload = buildRecapSavePayload(manual, ungroundedRecap);
    expect(ungroundedPayload.source).toBe("ai_generated");

    const groundedPayload = buildRecapSavePayload(manual, {
      ...ungroundedRecap,
      is_grounded: true,
    });
    expect(groundedPayload.source).toBe("manual_pdf");
  });

  it("should_truncate_qa_heading_to_500_chars_when_question_exceeds_limit", () => {
    const longQuestion = "Q".repeat(650);
    const answer: RuleAnswerResponse = {
      game_id: "catan",
      question: longQuestion,
      answer_markdown: "Trade 4:1 with the bank.",
      citations: [],
      source: "manual_pdf",
      found_in_rules: true,
      is_verified: true,
    };

    const payload = buildQaSavePayload("Catan", answer);

    expect(payload.entry_type).toBe("qa_answer");
    expect(payload.prompt_or_heading.length).toBe(MAX_HEADING_LENGTH);
    expect(payload.prompt_or_heading.endsWith("...")).toBe(true);
    expect(payload.content_markdown).toBe("Trade 4:1 with the bank.");
  });
});

function createManual(overrides: Partial<GameManualResponse> = {}): GameManualResponse {
  return {
    manual_id: "m-1",
    game_id: "catan",
    game_title: "Catan",
    source: "manual_pdf",
    edition: "5th Edition",
    status: "ready",
    is_verified: true,
    summary_markdown: "Overview.",
    source_url_or_path: "incoming/catan.pdf",
    bgg_id: null,
    product_code: null,
    indexed_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}
