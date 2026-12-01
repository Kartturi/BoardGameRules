import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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
