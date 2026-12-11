import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/client";
import type { RuleAnswerResponse } from "../../api/types";
import { RuleQaPanel } from "./RuleQaPanel";
import { useRuleQa } from "./useRuleQa";

describe("RuleQaPanel", () => {
  it("should_submit_question_display_markdown_answer_and_expand_citation_excerpts", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse(
        createRuleAnswer({
          question: "How does the robber work?",
          answer_markdown: "Move the robber and **steal 1 card**.",
          found_in_rules: true,
          citations: [
            {
              chunk_id: "c-robber",
              game_id: "catan",
              page_number: 6,
              section_title: "Rolling a 7",
              text: "Any player with more than 7 cards discards half.",
            },
          ],
        }),
      ),
    );

    render(<RuleQaHarness fetchImpl={mockFetch} />);

    const input = screen.getByLabelText("Rule question");
    await user.type(input, "How does the robber work?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "How does the robber work?" }),
      ).toBeInTheDocument();
    });
    expect(input).toHaveValue("");
    expect(screen.getByText("steal 1 card")).toBeInTheDocument();
    expect(screen.getByText("Official PDF")).toBeInTheDocument();
    expect(screen.getByText("Sources (1)")).toBeInTheDocument();

    const citationButton = screen.getByRole("button", { name: /Page 6 — Rolling a 7/ });
    expect(citationButton).toHaveAttribute("aria-expanded", "false");
    await user.click(citationButton);
    expect(citationButton).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText("Any player with more than 7 cards discards half."),
    ).toBeInTheDocument();
  });

  it("should_display_not_found_in_rules_notice_when_found_in_rules_is_false", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse(
        createRuleAnswer({
          question: "Can we play with 7 players?",
          answer_markdown: "Standard rules cover 3–4 players.",
          found_in_rules: false,
          source: "ai_generated",
          is_verified: false,
          citations: [],
        }),
      ),
    );

    render(<RuleQaHarness fetchImpl={mockFetch} />);

    await user.type(screen.getByLabelText("Rule question"), "Can we play with 7 players?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Not explicitly covered in the indexed rulebook excerpts — showing an unofficial AI answer.",
        ),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("AI-Generated · Unverified")).toBeInTheDocument();
  });

  it("should_preserve_question_input_and_show_error_when_ask_request_fails", async () => {
    const user = userEvent.setup();
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ detail: "Upstream AI error." }, 502));

    render(<RuleQaHarness fetchImpl={mockFetch} />);

    const input = screen.getByLabelText("Rule question");
    await user.type(input, "What is the longest road minimum?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Upstream AI error.");
    });
    expect(input).toHaveValue("What is the longest road minimum?");
  });

  it("should_not_submit_when_question_is_blank_whitespace", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>();

    render(<RuleQaHarness fetchImpl={mockFetch} />);

    const input = screen.getByLabelText("Rule question");
    await user.type(input, "    ");
    const submitButton = screen.getByRole("button", { name: "Ask Question" });
    expect(submitButton).toBeDisabled();
    await user.click(submitButton);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("should_prepend_newest_question_at_top_when_multiple_questions_asked", async () => {
    const user = userEvent.setup();
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createJsonResponse(
          createRuleAnswer({
            question: "First question?",
            answer_markdown: "First answer.",
          }),
        ),
      )
      .mockResolvedValueOnce(
        createJsonResponse(
          createRuleAnswer({
            question: "Second question?",
            answer_markdown: "Second answer.",
          }),
        ),
      );

    render(<RuleQaHarness fetchImpl={mockFetch} />);

    const input = screen.getByLabelText("Rule question");
    await user.type(input, "First question?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "First question?" })).toBeInTheDocument();
    });

    await user.type(input, "Second question?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Second question?" })).toBeInTheDocument();
    });

    const headings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Second question?", "First question?"]);
  });
});

function RuleQaHarness({ fetchImpl }: { readonly fetchImpl: typeof fetch }) {
  const apiClient = new ApiClient({
    baseUrl: "https://api.example.com",
    getToken: () => "jwt",
    fetchImpl,
  });
  const ruleQa = useRuleQa(apiClient, "Catan");

  return (
    <RuleQaPanel
      gameTitle="Catan"
      entries={ruleQa.entries}
      isSubmitting={ruleQa.isSubmitting}
      error={ruleQa.error}
      onAsk={ruleQa.askQuestion}
    />
  );
}

function createRuleAnswer(overrides: Partial<RuleAnswerResponse> = {}): RuleAnswerResponse {
  return {
    game_id: "catan",
    question: "How does trading work?",
    answer_markdown: "Trade on your turn.",
    citations: [],
    source: "manual_pdf",
    found_in_rules: true,
    is_verified: true,
    ...overrides,
  };
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
