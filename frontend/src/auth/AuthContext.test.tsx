import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGoogleLogout } = vi.hoisted(() => ({
  mockGoogleLogout: vi.fn(),
}));

vi.mock("@react-oauth/google", () => ({
  googleLogout: mockGoogleLogout,
}));

import { AuthProvider } from "./AuthContext";
import { useAuth } from "./authState";
import { readSessionToken, writeSessionToken } from "./tokenStorage";

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function AuthConsumerProbe() {
  const { status, user, sessionNotice, bootError, retryBootstrap, signOut, apiClient } = useAuth();
  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="user">{user ? user.display_name : "none"}</p>
      <p data-testid="notice">{sessionNotice ?? "none"}</p>
      <p data-testid="boot-error">{bootError ?? "none"}</p>
      <button type="button" onClick={retryBootstrap}>
        Retry
      </button>
      <button type="button" onClick={signOut}>
        SignOut
      </button>
      <button
        type="button"
        onClick={() => {
          void apiClient.request("/api/v1/games").catch(() => undefined);
        }}
      >
        CallProtected
      </button>
    </div>
  );
}

describe("AuthContext", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockGoogleLogout.mockReset();
  });

  it("should_restore_session_when_token_exists_and_auth_me_succeeds", async () => {
    writeSessionToken("valid-jwt");
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return createJsonResponse({
          user_id: "u-1",
          email: "player@example.com",
          display_name: "Alice",
          is_admin: false,
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <AuthProvider baseUrl="" fetchImpl={mockFetch}>
        <AuthConsumerProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });
    expect(screen.getByTestId("user")).toHaveTextContent("Alice");
  });

  it("should_clear_stale_token_and_show_unauthenticated_when_auth_me_returns_401", async () => {
    writeSessionToken("stale-jwt");
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return createJsonResponse({ detail: "Token expired" }, 401);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <AuthProvider baseUrl="" fetchImpl={mockFetch}>
        <AuthConsumerProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });
    expect(readSessionToken()).toBeNull();
    expect(screen.getByTestId("notice")).toHaveTextContent("none");
  });

  it("should_enter_boot_error_state_and_recover_when_retry_succeeds", async () => {
    const user = userEvent.setup();
    let shouldFail = true;
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      if (shouldFail) {
        return createJsonResponse({ detail: "Backend unavailable" }, 503);
      }
      return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
    });

    render(
      <AuthProvider baseUrl="" fetchImpl={mockFetch}>
        <AuthConsumerProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("boot_error");
    });
    expect(screen.getByTestId("boot-error")).toHaveTextContent("Backend unavailable");

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });
  });

  it("should_clear_token_and_set_session_notice_when_authenticated_call_receives_401", async () => {
    const user = userEvent.setup();
    writeSessionToken("valid-then-expired-jwt");
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({ auth_mode: "dev_local", google_client_id: null });
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return createJsonResponse({
          user_id: "u-1",
          email: "player@example.com",
          display_name: "Alice",
          is_admin: false,
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      if (url.endsWith("/api/v1/games")) {
        return createJsonResponse({ detail: "Expired" }, 401);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <AuthProvider baseUrl="" fetchImpl={mockFetch}>
        <AuthConsumerProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });

    await user.click(screen.getByRole("button", { name: "CallProtected" }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    });
    expect(readSessionToken()).toBeNull();
    expect(screen.getByTestId("notice")).toHaveTextContent(
      "Your session expired. Please sign in again.",
    );
  });

  it("should_clear_storage_and_call_google_logout_when_signing_out_in_google_mode", async () => {
    const user = userEvent.setup();
    writeSessionToken("google-session-jwt");
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/config")) {
        return createJsonResponse({
          auth_mode: "google",
          google_client_id: "google-client-123.apps.googleusercontent.com",
        });
      }
      if (url.endsWith("/api/v1/auth/me")) {
        return createJsonResponse({
          user_id: "u-2",
          email: "google@example.com",
          display_name: "Bob",
          is_admin: true,
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    render(
      <AuthProvider baseUrl="" fetchImpl={mockFetch}>
        <AuthConsumerProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("authenticated");
    });

    await user.click(screen.getByRole("button", { name: "SignOut" }));

    expect(mockGoogleLogout).toHaveBeenCalledTimes(1);
    expect(readSessionToken()).toBeNull();
    expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
  });
});
