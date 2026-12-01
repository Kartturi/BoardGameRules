import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedUserEntryResponse } from "../../api/types";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
}));

import { AuthProvider } from "../../auth/AuthContext";
import { writeSessionToken } from "../../auth/tokenStorage";
import { HistoryPage } from "./HistoryPage";

describe("HistoryPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_expand_saved_entry_and_render_safe_markdown_content", async () => {
    const user = userEvent.setup();
    const entries: readonly SavedUserEntryResponse[] = [
      {
        entry_id: "e-1",
        game_id: "catan",
        game_title: "Catan",
        entry_type: "qa_answer",
        prompt_or_heading: "How does the robber work?",
        content_markdown: "Move the robber and **steal 1 card**. <script>window.x=1</script>",
        source: "manual_pdf",
        created_at: "2026-01-15T12:00:00Z",
      },
      {
        entry_id: "e-2",
        game_id: "azul",
        game_title: "Azul",
        entry_type: "quick_recap",
        prompt_or_heading: "Azul — Quick Recap",
        content_markdown: "Draft tiles to complete rows.",
        source: "ai_generated",
        created_at: "2026-01-16T12:00:00Z",
      },
    ];

    const mockFetch = createHistoryFetchMock(async () => createJsonResponse({ entries }));
    const { container } = renderHistoryPage(mockFetch);

    await waitFor(() => {
      expect(screen.getByText("How does the robber work?")).toBeInTheDocument();
    });
    expect(screen.getByText("Azul — Quick Recap")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Quick Recaps/ }));
    expect(screen.queryByText("How does the robber work?")).not.toBeInTheDocument();
    expect(screen.getByText("Azul — Quick Recap")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^All/ }));
    const viewButtons = screen.getAllByRole("button", { name: "View Content" });
    const firstViewButton = viewButtons[0];
    if (!firstViewButton) {
      throw new Error("Expected at least one View Content button.");
    }
    await user.click(firstViewButton);

    expect(screen.getByText("steal 1 card")).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
  });

  it("should_render_empty_state_with_link_to_games_when_history_is_empty", async () => {
    const mockFetch = createHistoryFetchMock(async () => createJsonResponse({ entries: [] }));

    renderHistoryPage(mockFetch);

    await waitFor(() => {
      expect(
        screen.getByText("You have not saved any rules, Quick Recaps, or Q&A answers yet."),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Browse Games" })).toHaveAttribute("href", "/games");
  });
});

function renderHistoryPage(fetchImpl: typeof fetch) {
  writeSessionToken("active-jwt");
  return render(
    <MemoryRouter initialEntries={["/history"]}>
      <AuthProvider baseUrl="" fetchImpl={fetchImpl}>
        <Routes>
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/games" element={<h1>Games Catalog</h1>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

function createHistoryFetchMock(handler: () => Promise<Response>): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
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
    if (url.endsWith("/api/v1/history")) {
      return handler();
    }
    throw new Error(`Unexpected URL: ${url}`);
  });
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
