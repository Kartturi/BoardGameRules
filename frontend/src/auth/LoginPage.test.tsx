import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@react-oauth/google", () => ({
  googleLogout: vi.fn(),
  GoogleOAuthProvider: ({ clientId, children }: { clientId: string; children: ReactNode }) => (
    <div data-testid="google-provider" data-client-id={clientId}>
      {children}
    </div>
  ),
  GoogleLogin: ({ onSuccess }: { onSuccess: (response: { credential?: string }) => void }) => (
    <button type="button" onClick={() => onSuccess({ credential: "fake-google-id-token" })}>
      Continue with Google
    </button>
  ),
}));

import { AuthProvider } from "./AuthContext";
import { LoginPage } from "./LoginPage";

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderLoginFlow(fetchImpl: typeof fetch, initialPath = "/login") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <AuthProvider baseUrl="" fetchImpl={fetchImpl}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/games" element={<h1>Games Destination</h1>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("LoginPage", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("should_render_dev_local_form_and_sign_in_when_auth_mode_is_dev_local", async () => {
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
            user_id: "u-dev",
            email: "tester@localhost.local",
            display_name: "Tester",
            is_admin: true,
            created_at: "2026-01-01T00:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderLoginFlow(mockFetch);

    await waitFor(() => {
      expect(screen.getByText("Local Development Mode")).toBeInTheDocument();
    });

    const emailInput = screen.getByLabelText("Email");
    const nameInput = screen.getByLabelText("Display name");
    await user.clear(emailInput);
    await user.type(emailInput, "tester@localhost.local");
    await user.clear(nameInput);
    await user.type(nameInput, "Tester");
    await user.click(screen.getByRole("button", { name: "Sign in (Local Dev)" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Games Destination" })).toBeInTheDocument();
    });
  });

  it("should_display_error_banner_without_clearing_message_when_login_returns_401", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({
          auth_mode: "google",
          google_client_id: "client-id-abc",
        });
      }
      if (url.endsWith("/api/v1/auth/google")) {
        return createJsonResponse({ detail: "Google account email is not verified." }, 401);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderLoginFlow(mockFetch);

    const googleButton = await screen.findByRole("button", { name: "Continue with Google" });
    await user.click(googleButton);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Google account email is not verified.");
    });
    expect(
      screen.queryByText("Your session expired. Please sign in again."),
    ).not.toBeInTheDocument();
  });

  it("should_render_google_sign_in_when_auth_mode_is_google_with_client_id", async () => {
    const user = userEvent.setup();
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({
          auth_mode: "google",
          google_client_id: "client-id-123",
        });
      }
      if (url.endsWith("/api/v1/auth/google")) {
        return createJsonResponse({
          access_token: "google-jwt",
          token_type: "bearer",
          expires_in: 3600,
          user: {
            user_id: "u-g",
            email: "player@gmail.com",
            display_name: "Player One",
            is_admin: false,
            created_at: "2026-01-01T00:00:00Z",
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    renderLoginFlow(mockFetch);

    const provider = await screen.findByTestId("google-provider");
    expect(provider).toHaveAttribute("data-client-id", "client-id-123");

    await user.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Games Destination" })).toBeInTheDocument();
    });
  });
});
