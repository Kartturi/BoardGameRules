import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GameRouteState } from "./gameHelpers";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
}));

import { AuthProvider } from "../../auth/AuthContext";
import { writeSessionToken } from "../../auth/tokenStorage";
import { GamesPage } from "./GamesPage";

describe("GamesPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_list_cached_games_and_load_more_pages_when_clicking_load_more", async () => {
    const user = userEvent.setup();
    const mockFetch = createGamesFetchMock(async (url) => {
      if (url === "/api/v1/games?limit=24&offset=0") {
        return createJsonResponse({
          games: [createGameSummary("catan", "Catan"), createGameSummary("wingspan", "Wingspan")],
          total: 3,
          limit: 24,
          offset: 0,
        });
      }
      if (url === "/api/v1/games?limit=24&offset=2") {
        return createJsonResponse({
          games: [createGameSummary("brass", "Brass: Birmingham")],
          total: 3,
          limit: 24,
          offset: 2,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderGamesFlow(mockFetch);

    await waitFor(() => {
      expect(screen.getByText("Catan")).toBeInTheDocument();
    });
    expect(screen.getByText("Wingspan")).toBeInTheDocument();
    expect(screen.getByText("Showing 2 of 3 games")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Load more" }));

    await waitFor(() => {
      expect(screen.getByText("Brass: Birmingham")).toBeInTheDocument();
    });
    expect(screen.getByText("Showing 3 of 3 games")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("should_reset_offset_and_replace_list_when_search_query_changes", async () => {
    const user = userEvent.setup();
    const mockFetch = createGamesFetchMock(async (url) => {
      if (url === "/api/v1/games?limit=24&offset=0") {
        return createJsonResponse({
          games: [createGameSummary("catan", "Catan")],
          total: 2,
          limit: 24,
          offset: 0,
        });
      }
      if (url === "/api/v1/games?limit=24&offset=1") {
        return createJsonResponse({
          games: [createGameSummary("wingspan", "Wingspan")],
          total: 2,
          limit: 24,
          offset: 1,
        });
      }
      if (url === "/api/v1/games?query=azul&limit=24&offset=0") {
        return createJsonResponse({
          games: [createGameSummary("azul", "Azul")],
          total: 1,
          limit: 24,
          offset: 0,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderGamesFlow(mockFetch);

    await waitFor(() => {
      expect(screen.getByText("Catan")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => {
      expect(screen.getByText("Wingspan")).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText("Search indexed games"), "azul");

    await waitFor(() => {
      expect(screen.getByText("Azul")).toBeInTheDocument();
    });
    expect(screen.queryByText("Catan")).not.toBeInTheDocument();
    expect(screen.queryByText("Wingspan")).not.toBeInTheDocument();
  });

  it("should_resolve_game_and_navigate_with_resolved_manual_state", async () => {
    const user = userEvent.setup();
    const mockFetch = createGamesFetchMock(async (url, init) => {
      if (url === "/api/v1/games?limit=24&offset=0") {
        return createJsonResponse({ games: [], total: 0, limit: 24, offset: 0 });
      }
      if (url === "/api/v1/games/resolve" && init?.method === "POST") {
        expect(init.body).toBe(JSON.stringify({ game_title: "Dune: Imperium" }));
        return createJsonResponse({
          manual: {
            manual_id: "m-dune",
            game_id: "dune_imperium",
            game_title: "Dune: Imperium",
            source: "ai_generated",
            edition: "Standard",
            status: "ready",
            is_verified: false,
            summary_markdown: "# Setup\nPlace agents.",
            source_url_or_path: null,
            bgg_id: null,
            product_code: null,
            indexed_at: "2026-01-01T00:00:00Z",
          },
          from_cache: false,
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderGamesFlow(mockFetch);

    await waitFor(() => {
      expect(screen.getByText(/No rulebooks in the library yet/)).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText("Board game title"), "  Dune: Imperium  ");
    await user.click(screen.getByRole("button", { name: "Resolve Rules" }));

    await waitFor(() => {
      expect(screen.getByTestId("workspace-probe")).toHaveTextContent(
        "/games/dune_imperium:Dune: Imperium:false",
      );
    });
  });

  it("should_show_error_banner_when_resolve_request_fails", async () => {
    const user = userEvent.setup();
    const mockFetch = createGamesFetchMock(async (url, init) => {
      if (url === "/api/v1/games?limit=24&offset=0") {
        return createJsonResponse({ games: [], total: 0, limit: 24, offset: 0 });
      }
      if (url === "/api/v1/games/resolve" && init?.method === "POST") {
        return createJsonResponse({ detail: "Rulebook service unavailable." }, 502);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderGamesFlow(mockFetch);

    await waitFor(() => {
      expect(screen.getByLabelText("Board game title")).toBeInTheDocument();
    });

    const input = screen.getByLabelText("Board game title");
    await user.type(input, "Unknown Board Game");
    await user.click(screen.getByRole("button", { name: "Resolve Rules" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Rulebook service unavailable.");
    });
    expect(input).toHaveValue("Unknown Board Game");
  });
});

function renderGamesFlow(fetchImpl: typeof fetch) {
  writeSessionToken("active-jwt");
  return render(
    <MemoryRouter initialEntries={["/games"]}>
      <AuthProvider baseUrl="" fetchImpl={fetchImpl}>
        <Routes>
          <Route path="/games" element={<GamesPage />} />
          <Route path="/games/:gameId" element={<WorkspaceRouteProbe />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

function WorkspaceRouteProbe() {
  const location = useLocation();
  const state = (location.state as GameRouteState | null) ?? null;
  return (
    <div data-testid="workspace-probe">
      {`${location.pathname}:${state?.resolvedManual?.game_title ?? "none"}:${String(state?.fromCache)}`}
    </div>
  );
}

function createGamesFetchMock(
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

function createGameSummary(gameId: string, gameTitle: string) {
  return {
    manual_id: `manual-${gameId}`,
    game_id: gameId,
    game_title: gameTitle,
    edition: "Standard",
    source: "manual_pdf",
    is_verified: true,
    indexed_at: "2026-01-01T00:00:00Z",
  };
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
