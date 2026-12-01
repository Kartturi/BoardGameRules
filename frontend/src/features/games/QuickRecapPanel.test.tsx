import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "../../api/client";
import type { GameManualResponse, QuickRecapResponse, RuleSectionResponse } from "../../api/types";
import { QuickRecapPanel } from "./QuickRecapPanel";
import { useQuickRecap } from "./useQuickRecap";

describe("QuickRecapPanel", () => {
  it("should_generate_and_display_structured_quick_recap_with_grounded_badge_and_citations", async () => {
    const user = userEvent.setup();
    const recapResponse = createRecapResponse({
      is_grounded: true,
      cited_chunk_ids: ["chunk-1"],
    });
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(recapResponse));

    render(<QuickRecapHarness fetchImpl={mockFetch} />);

    await user.click(screen.getByRole("button", { name: "Generate Quick Recap" }));

    await waitFor(() => {
      expect(screen.getByText("Grounded in Rulebook")).toBeInTheDocument();
    });
    expect(screen.getByText("Reach 10 victory points first.")).toBeInTheDocument();
    expect(screen.getByText("Place 2 settlements and 2 roads.")).toBeInTheDocument();
    expect(screen.getByText("Roll dice for resource production.")).toBeInTheDocument();
    expect(
      screen.getByText("Cannot hold more than 7 cards when a 7 is rolled."),
    ).toBeInTheDocument();

    const citationToggle = screen.getByRole("button", { name: /Page 4 — Setup/ });
    await user.click(citationToggle);
    expect(screen.getByText("Each player starts with 2 settlements.")).toBeInTheDocument();
  });

  it("should_show_ungrounded_warning_badge_when_recap_is_not_grounded", () => {
    const ungroundedRecap = createRecapResponse({
      is_grounded: false,
      cited_chunk_ids: [],
    });

    render(
      <QuickRecapPanel
        manual={createManual()}
        sections={[]}
        recap={ungroundedRecap}
        isLoading={false}
        error={null}
        onGenerate={vi.fn()}
      />,
    );

    expect(screen.getByText("AI Summary · Not Grounded in Indexed PDF")).toBeInTheDocument();
  });

  it("should_display_error_banner_with_retry_when_recap_request_fails", async () => {
    const user = userEvent.setup();
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(createJsonResponse({ detail: "Gemini quota exceeded." }, 502))
      .mockResolvedValueOnce(createJsonResponse(createRecapResponse()));

    render(<QuickRecapHarness fetchImpl={mockFetch} />);

    await user.click(screen.getByRole("button", { name: "Generate Quick Recap" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Gemini quota exceeded.");
    });

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(screen.getByText("Grounded in Rulebook")).toBeInTheDocument();
    });
  });

  it("should_prevent_duplicate_requests_while_recap_is_loading", async () => {
    const user = userEvent.setup();
    let resolveFetch: ((response: Response) => void) | undefined;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(<QuickRecapHarness fetchImpl={mockFetch} />);

    const generateButton = screen.getByRole("button", { name: "Generate Quick Recap" });
    await user.click(generateButton);
    expect(generateButton).toBeDisabled();
    await user.click(generateButton);

    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolveFetch?.(createJsonResponse(createRecapResponse()));
    await waitFor(() => {
      expect(screen.getByText("Grounded in Rulebook")).toBeInTheDocument();
    });
  });
});

function QuickRecapHarness({ fetchImpl }: { readonly fetchImpl: typeof fetch }) {
  const apiClient = new ApiClient({
    baseUrl: "https://api.example.com",
    getToken: () => "jwt",
    fetchImpl,
  });
  const manual = createManual();
  const sections: readonly RuleSectionResponse[] = [
    {
      chunk_id: "chunk-1",
      page_number: 4,
      section_title: "Setup",
      text: "Each player starts with 2 settlements.",
    },
  ];
  const quickRecap = useQuickRecap(apiClient, manual.game_title);

  return (
    <QuickRecapPanel
      manual={manual}
      sections={sections}
      recap={quickRecap.recap}
      isLoading={quickRecap.isLoading}
      error={quickRecap.error}
      onGenerate={quickRecap.generateRecap}
    />
  );
}

function createManual(): GameManualResponse {
  return {
    manual_id: "m-catan",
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
  };
}

function createRecapResponse(overrides: Partial<QuickRecapResponse> = {}): QuickRecapResponse {
  return {
    game_title: "Catan",
    goal: "Reach 10 victory points first.",
    setup_highlights: ["Place 2 settlements and 2 roads."],
    turn_summary: ["Roll dice for resource production."],
    key_rules_to_remember: ["Cannot hold more than 7 cards when a 7 is rolled."],
    is_grounded: true,
    cited_chunk_ids: ["chunk-1"],
    markdown: "# Quick Recap",
    ...overrides,
  };
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
