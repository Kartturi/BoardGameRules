import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GameManualResponse, RuleSectionResponse } from "../../api/types";
import type { GameRouteState } from "./gameHelpers";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
}));

import { AuthProvider } from "../../auth/AuthContext";
import { writeSessionToken } from "../../auth/tokenStorage";
import { GameWorkspacePage } from "./GameWorkspacePage";

describe("GameWorkspacePage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_load_manual_and_sections_for_verified_game", async () => {
    const manual = createManual({
      game_id: "catan",
      game_title: "Catan",
      source: "internet_api",
      is_verified: true,
      source_url_or_path: "https://catan.example/rules.pdf",
      cover_image_data_url: "data:image/jpeg;base64,/9j/4AAQ==",
      summary_markdown: "Collect resources and build settlements.",
    });
    const sections: readonly RuleSectionResponse[] = [
      { chunk_id: "c-1", page_number: 3, section_title: "Setup", text: "Place two settlements." },
    ];

    const mockFetch = createWorkspaceFetchMock(async (url) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/catan/sections") {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "internet_api",
          is_verified: true,
          sections,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/catan", mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Catan" })).toBeInTheDocument();
    });
    expect(screen.getByText("Web Rulebook")).toBeInTheDocument();
    expect(screen.getByAltText("Catan rulebook cover")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,/9j/4AAQ==",
    );
    expect(screen.getByRole("link", { name: "View original source" })).toHaveAttribute(
      "href",
      "https://catan.example/rules.pdf",
    );
    expect(screen.getByText("Collect resources and build settlements.")).toBeInTheDocument();
    expect(screen.getByText("Page 3")).toBeInTheDocument();
    expect(screen.getByText("Place two settlements.")).toBeInTheDocument();
  });

  it("should_render_ephemeral_ai_fallback_from_route_state_without_calling_sections_or_404ing", async () => {
    const fallbackManual = createManual({
      game_id: "dune_imperium",
      game_title: "Dune: Imperium",
      source: "ai_generated",
      is_verified: false,
      summary_markdown: "Deploy agents to faction spaces.",
      source_url_or_path: null,
    });
    const routeState: GameRouteState = {
      resolvedManual: fallbackManual,
      fromCache: false,
    };

    const mockFetch = createWorkspaceFetchMock(async (url) => {
      throw new Error(`Should not fetch manual or sections for ephemeral AI fallback: ${url}`);
    });

    renderWorkspace({ pathname: "/games/dune_imperium", state: routeState }, mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Dune: Imperium" })).toBeInTheDocument();
    });
    expect(screen.getByText("AI-Generated · Unverified")).toBeInTheDocument();
    expect(screen.getByText(/AI-generated fallback preview/)).toBeInTheDocument();
    expect(screen.getByText("Deploy agents to faction spaces.")).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalledWith(
      expect.stringContaining("/sections"),
      expect.anything(),
    );
  });

  it("should_render_not_found_state_when_direct_visit_returns_404", async () => {
    const mockFetch = createWorkspaceFetchMock(async (url) => {
      if (url === "/api/v1/games/missing_game") {
        return createJsonResponse({ detail: "Manual not found." }, 404);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/missing_game", mockFetch);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Rulebook not found in library" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Go to Game Library" })).toHaveAttribute(
      "href",
      "/games",
    );
  });

  it("should_slice_large_section_lists_and_expand_when_clicking_show_more", async () => {
    const user = userEvent.setup();
    const manual = createManual({
      game_id: "gloomhaven",
      game_title: "Gloomhaven",
      source: "manual_pdf",
      is_verified: true,
      source_url_or_path: "incoming/gloomhaven.pdf",
    });
    const sections: readonly RuleSectionResponse[] = Array.from({ length: 30 }, (_, index) => ({
      chunk_id: `chunk-${index + 1}`,
      page_number: index + 1,
      section_title: `Rule Section ${index + 1}`,
      text: `Detailed rule explanation number ${index + 1}.`,
    }));

    const mockFetch = createWorkspaceFetchMock(async (url) => {
      if (url === "/api/v1/games/gloomhaven") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/gloomhaven/sections") {
        return createJsonResponse({
          game_id: "gloomhaven",
          game_title: "Gloomhaven",
          source: "manual_pdf",
          is_verified: true,
          sections,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/gloomhaven", mockFetch);

    await waitFor(() => {
      expect(screen.getByText("Detailed rule explanation number 25.")).toBeInTheDocument();
    });
    expect(screen.queryByText("Detailed rule explanation number 26.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show more sections (5 remaining)" }));

    expect(screen.getByText("Detailed rule explanation number 26.")).toBeInTheDocument();
    expect(screen.getByText("Detailed rule explanation number 30.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show more sections/ })).not.toBeInTheDocument();
  });

  it("should_not_render_storage_file_key_as_clickable_link", async () => {
    const manual = createManual({
      game_id: "catan",
      game_title: "Catan",
      source: "manual_pdf",
      is_verified: true,
      source_url_or_path: "incoming/catan.pdf",
    });

    const mockFetch = createWorkspaceFetchMock(async (url) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/catan/sections") {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "manual_pdf",
          is_verified: true,
          sections: [],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/catan", mockFetch);

    await waitFor(() => {
      expect(screen.getByText("Source reference: incoming/catan.pdf")).toBeInTheDocument();
    });
    expect(screen.queryByRole("link", { name: "View original source" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /incoming\/catan\.pdf/ })).not.toBeInTheDocument();
  });

  it("should_preserve_recap_and_qa_state_when_switching_tabs_within_same_game", async () => {
    const user = userEvent.setup();
    const manual = createManual({ game_id: "catan", game_title: "Catan", is_verified: true });
    const mockFetch = createWorkspaceFetchMock(async (url, init) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/catan/sections") {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "manual_pdf",
          is_verified: true,
          sections: [],
        });
      }
      if (url === "/api/v1/games/recap" && init?.method === "POST") {
        return createJsonResponse({
          game_title: "Catan",
          goal: "Reach 10 victory points.",
          setup_highlights: ["Build 2 settlements."],
          turn_summary: ["Roll dice."],
          key_rules_to_remember: ["Robber activates on 7."],
          is_grounded: true,
          cited_chunk_ids: [],
          markdown: "# Recap",
        });
      }
      if (url === "/api/v1/games/ask" && init?.method === "POST") {
        return createJsonResponse({
          game_id: "catan",
          question: "How many cards trigger discard?",
          answer_markdown: "More than 7 cards.",
          citations: [],
          source: "manual_pdf",
          found_in_rules: true,
          is_verified: true,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/catan", mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Quick Recap" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Quick Recap" }));
    await user.click(screen.getByRole("button", { name: "Generate Quick Recap" }));
    await waitFor(() => {
      expect(screen.getByText("Reach 10 victory points.")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Ask Q&A" }));
    await user.type(screen.getByLabelText("Rule question"), "How many cards trigger discard?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));
    await waitFor(() => {
      expect(screen.getByText("More than 7 cards.")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Rules" }));
    expect(screen.getByText("Overview rules.")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Quick Recap" }));
    expect(screen.getByText("Reach 10 victory points.")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /Ask Q&A/ }));
    expect(screen.getByText("More than 7 cards.")).toBeInTheDocument();
  });

  it("should_reset_recap_and_qa_state_when_navigating_to_different_game", async () => {
    const user = userEvent.setup();
    const catanManual = createManual({ game_id: "catan", game_title: "Catan", is_verified: true });
    const azulManual = createManual({ game_id: "azul", game_title: "Azul", is_verified: true });

    const mockFetch = createWorkspaceFetchMock(async (url, init) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(catanManual);
      }
      if (url === "/api/v1/games/azul") {
        return createJsonResponse(azulManual);
      }
      if (url.endsWith("/sections")) {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "manual_pdf",
          is_verified: true,
          sections: [],
        });
      }
      if (url === "/api/v1/games/recap" && init?.method === "POST") {
        return createJsonResponse({
          game_title: "Catan",
          goal: "Reach 10 victory points.",
          setup_highlights: [],
          turn_summary: [],
          key_rules_to_remember: [],
          is_grounded: true,
          cited_chunk_ids: [],
          markdown: "# Recap",
        });
      }
      if (url === "/api/v1/games/ask" && init?.method === "POST") {
        return createJsonResponse({
          game_id: "catan",
          question: "How to win Catan?",
          answer_markdown: "Score 10 points.",
          citations: [],
          source: "manual_pdf",
          found_in_rules: true,
          is_verified: true,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    writeSessionToken("active-jwt");
    render(
      <MemoryRouter initialEntries={["/games/catan"]}>
        <AuthProvider baseUrl="" fetchImpl={mockFetch}>
          <Link to="/games/azul">Switch to Azul</Link>
          <Routes>
            <Route path="/games" element={<h1>Games Catalog</h1>} />
            <Route path="/games/:gameId" element={<GameWorkspacePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Quick Recap" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Quick Recap" }));
    await user.click(screen.getByRole("button", { name: "Generate Quick Recap" }));
    await waitFor(() => {
      expect(screen.getByText("Reach 10 victory points.")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "Ask Q&A" }));
    await user.type(screen.getByLabelText("Rule question"), "How to win Catan?");
    await user.click(screen.getByRole("button", { name: "Ask Question" }));
    await waitFor(() => {
      expect(screen.getByText("Score 10 points.")).toBeInTheDocument();
    });

    await user.click(screen.getByRole("link", { name: "Switch to Azul" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Azul" })).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: "Rules" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Ask Q&A" })).toHaveTextContent("Ask Q&A");

    await user.click(screen.getByRole("tab", { name: "Quick Recap" }));
    expect(screen.queryByText("Reach 10 victory points.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Quick Recap" })).toBeInTheDocument();
  });

  it("should_save_full_rules_from_workspace_header_action_to_history", async () => {
    const user = userEvent.setup();
    const manual = createManual({
      game_id: "catan",
      game_title: "Catan",
      is_verified: true,
      summary_markdown: "Build roads and settlements.",
    });

    const mockFetch = createWorkspaceFetchMock(async (url, init) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/catan/sections") {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "manual_pdf",
          is_verified: true,
          sections: [],
        });
      }
      if (url === "/api/v1/history" && init?.method === "POST") {
        expect(init.body).toBe(
          JSON.stringify({
            game_title: "Catan",
            entry_type: "full_rules",
            prompt_or_heading: "Catan — Full Rules (5th Edition)",
            content_markdown: "Build roads and settlements.",
            source: "manual_pdf",
          }),
        );
        return createJsonResponse(
          {
            entry_id: "saved-1",
            game_id: "catan",
            game_title: "Catan",
            entry_type: "full_rules",
            prompt_or_heading: "Catan — Full Rules (5th Edition)",
            content_markdown: "Build roads and settlements.",
            source: "manual_pdf",
            created_at: "2026-01-01T00:00:00Z",
          },
          201,
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderWorkspace("/games/catan", mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save to History" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Save to History" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "✓ Saved" })).toBeDisabled();
    });
  });

  it("should_open_qa_tab_when_tab_query_param_is_qa_and_fallback_on_invalid_tab", async () => {
    const manual = createManual({ game_id: "catan", game_title: "Catan", is_verified: true });
    const mockFetch = createWorkspaceFetchMock(async (url) => {
      if (url === "/api/v1/games/catan") {
        return createJsonResponse(manual);
      }
      if (url === "/api/v1/games/catan/sections") {
        return createJsonResponse({
          game_id: "catan",
          game_title: "Catan",
          source: "manual_pdf",
          is_verified: true,
          sections: [],
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const { unmount } = renderWorkspace("/games/catan?tab=qa", mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Ask Q&A" })).toHaveAttribute("aria-selected", "true");
    });
    expect(screen.getByLabelText("Rule question")).toBeInTheDocument();

    unmount();

    renderWorkspace("/games/catan?tab=unknown", mockFetch);

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Rules" })).toHaveAttribute("aria-selected", "true");
    });
  });
});

function renderWorkspace(
  entry: string | { readonly pathname: string; readonly state: GameRouteState },
  fetchImpl: typeof fetch,
) {
  writeSessionToken("active-jwt");
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AuthProvider baseUrl="" fetchImpl={fetchImpl}>
        <Routes>
          <Route path="/games" element={<h1>Games Catalog</h1>} />
          <Route path="/games/:gameId" element={<GameWorkspacePage />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

function createWorkspaceFetchMock(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/v1/auth/config")) {
      return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
    }
    if (url.endsWith("/api/v1/auth/me")) {
      return createJsonResponse({
        user_id: "u-1",
        email: "player@example.com",
        display_name: "Player",
        is_admin: false,
        created_at: "2026-01-01T00:00:00Z",
      });
    }
    return handler(url, init);
  });
}

function createManual(overrides: Partial<GameManualResponse> = {}): GameManualResponse {
  return {
    manual_id: "m-1",
    game_id: "catan",
    game_title: "Catan",
    source: "manual_pdf",
    edition: "5th Edition",
    status: "ready",
    is_verified: true,
    summary_markdown: "Overview rules.",
    source_url_or_path: "incoming/catan.pdf",
    bgg_id: null,
    product_code: null,
    indexed_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
