import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
}));

import { AppRoutes } from "../App";
import { AuthProvider } from "../auth/AuthContext";
import { writeSessionToken } from "../auth/tokenStorage";

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createAuthenticatedFetch(isAdmin: boolean): typeof fetch {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/api/v1/auth/config")) {
      return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
    }
    if (url.endsWith("/api/v1/auth/me")) {
      return createJsonResponse({
        user_id: isAdmin ? "u-admin" : "u-user",
        email: isAdmin ? "admin@example.com" : "player@example.com",
        display_name: isAdmin ? "Admin User" : "Regular Player",
        is_admin: isAdmin,
        created_at: "2026-01-01T00:00:00Z",
      });
    }
    if (url.startsWith("/api/v1/games")) {
      return createJsonResponse({ games: [], total: 0, limit: 24, offset: 0 });
    }
    if (url.endsWith("/api/v1/history")) {
      return createJsonResponse({ entries: [] });
    }
    if (url.endsWith("/api/v1/admin/manuals/pending")) {
      return createJsonResponse({ items: [] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });
}

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="current-location">{`${location.pathname}${location.search}`}</p>;
}

describe("AppLayout & ProtectedRoute", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_hide_admin_nav_link_when_user_is_not_admin", async () => {
    writeSessionToken("regular-jwt");

    render(
      <MemoryRouter initialEntries={["/games"]}>
        <AuthProvider baseUrl="" fetchImpl={createAuthenticatedFetch(false)}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Regular Player")).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Games" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Saved History" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Admin Upload" })).not.toBeInTheDocument();
  });

  it("should_show_admin_nav_link_when_user_is_admin", async () => {
    writeSessionToken("admin-jwt");

    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AuthProvider baseUrl="" fetchImpl={createAuthenticatedFetch(true)}>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Admin User")).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "Admin Upload" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Admin PDF Upload" })).toBeInTheDocument();
  });

  it("should_redirect_non_admin_user_to_games_when_visiting_admin_route", async () => {
    writeSessionToken("regular-jwt");

    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AuthProvider baseUrl="" fetchImpl={createAuthenticatedFetch(false)}>
          <AppRoutes />
          <LocationProbe />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent("/games");
    });
    expect(screen.getByRole("heading", { name: "Game Library" })).toBeInTheDocument();
  });

  it("should_redirect_unauthenticated_user_to_login_and_restore_return_path_after_sign_in", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
      }
      if (url.endsWith("/api/v1/auth/dev-login")) {
        return createJsonResponse({
          access_token: "dev-jwt",
          token_type: "bearer",
          expires_in: 3600,
          user: {
            user_id: "u-1",
            email: "dev@localhost.local",
            display_name: "Local Developer",
            is_admin: false,
            created_at: "2026-01-01T00:00:00Z",
          },
        });
      }
      if (url.endsWith("/api/v1/history")) {
        return createJsonResponse({ entries: [] });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <MemoryRouter initialEntries={["/history?filter=recap"]}>
        <AuthProvider baseUrl="" fetchImpl={mockFetch}>
          <AppRoutes />
          <LocationProbe />
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Sign in to your rulebook assistant" }),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Sign in (Local Dev)" }));

    await waitFor(() => {
      expect(screen.getByTestId("current-location")).toHaveTextContent("/history?filter=recap");
    });
    expect(screen.getByRole("heading", { name: "Saved History" })).toBeInTheDocument();
  });
});
