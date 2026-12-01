import { describe, expect, it, vi } from "vitest";

import { fetchAuthConfig, fetchCurrentProfile, loginDevLocal, loginWithGoogle } from "./authApi";
import { ApiClient, ApiError } from "./client";
import type { AuthConfigResponse, AuthSessionResponse, UserProfileResponse } from "./types";

describe("authApi", () => {
  describe("fetchAuthConfig", () => {
    it("should_fetch_auth_config_without_authorization_header_when_called", async () => {
      const configPayload: AuthConfigResponse = {
        auth_mode: "dev_local",
        google_client_id: null,
      };
      const { client, mockFetch } = createTestClient({
        token: "existing-token",
        response: createJsonResponse(configPayload),
      });

      const result = await fetchAuthConfig(client);

      expect(result).toEqual(configPayload);
      const { url, init, headers } = getFirstFetchCall(mockFetch);
      expect(url).toBe("https://api.example.com/api/v1/auth/config");
      expect(init?.method).toBe("GET");
      expect(headers.has("Authorization")).toBe(false);
    });

    it("should_forward_abort_signal_when_fetching_auth_config", async () => {
      const controller = new AbortController();
      const { client, mockFetch } = createTestClient({
        response: createJsonResponse({ auth_mode: "google", google_client_id: "client-id" }),
      });

      await fetchAuthConfig(client, controller.signal);

      expect(getFirstFetchCall(mockFetch).init?.signal).toBe(controller.signal);
    });
  });

  describe("loginWithGoogle", () => {
    it("should_post_google_id_token_without_authorization_header_when_logging_in", async () => {
      const sessionPayload = createSessionResponse();
      const { client, mockFetch } = createTestClient({
        token: "stale-token",
        response: createJsonResponse(sessionPayload),
      });

      const result = await loginWithGoogle(client, "google-id-token-123");

      expect(result).toEqual(sessionPayload);
      const { url, init, headers } = getFirstFetchCall(mockFetch);
      expect(url).toBe("https://api.example.com/api/v1/auth/google");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(JSON.stringify({ id_token: "google-id-token-123" }));
      expect(headers.has("Authorization")).toBe(false);
    });

    it("should_suppress_on_unauthorized_callback_when_google_login_fails_with_401", async () => {
      const onUnauthorized = vi.fn();
      const { client } = createTestClient({
        onUnauthorized,
        response: createJsonResponse({ detail: "Invalid Google ID token." }, 401),
      });

      await expect(loginWithGoogle(client, "bad-token")).rejects.toBeInstanceOf(ApiError);
      expect(onUnauthorized).not.toHaveBeenCalled();
    });
  });

  describe("loginDevLocal", () => {
    it("should_post_dev_credentials_without_authorization_header_when_logging_in", async () => {
      const sessionPayload = createSessionResponse();
      const { client, mockFetch } = createTestClient({
        token: "stale-token",
        response: createJsonResponse(sessionPayload),
      });

      const result = await loginDevLocal(client, {
        email: "dev@localhost.local",
        display_name: "Local Developer",
      });

      expect(result).toEqual(sessionPayload);
      const { url, init, headers } = getFirstFetchCall(mockFetch);
      expect(url).toBe("https://api.example.com/api/v1/auth/dev-login");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBe(
        JSON.stringify({ email: "dev@localhost.local", display_name: "Local Developer" }),
      );
      expect(headers.has("Authorization")).toBe(false);
    });

    it("should_post_empty_object_when_dev_login_credentials_are_omitted", async () => {
      const { client, mockFetch } = createTestClient({
        response: createJsonResponse(createSessionResponse()),
      });

      await loginDevLocal(client);

      expect(getFirstFetchCall(mockFetch).init?.body).toBe("{}");
    });
  });

  describe("fetchCurrentProfile", () => {
    it("should_request_profile_with_bearer_token_when_called", async () => {
      const profilePayload = createUserProfile();
      const { client, mockFetch } = createTestClient({
        token: "active-jwt-token",
        response: createJsonResponse(profilePayload),
      });

      const result = await fetchCurrentProfile(client);

      expect(result).toEqual(profilePayload);
      const { url, init, headers } = getFirstFetchCall(mockFetch);
      expect(url).toBe("https://api.example.com/api/v1/auth/me");
      expect(init?.method).toBe("GET");
      expect(headers.get("Authorization")).toBe("Bearer active-jwt-token");
    });

    it("should_suppress_on_unauthorized_callback_when_notify_on_unauthorized_is_false", async () => {
      const onUnauthorized = vi.fn();
      const { client } = createTestClient({
        token: "expired-jwt-token",
        onUnauthorized,
        response: createJsonResponse({ detail: "Token expired" }, 401),
      });

      await expect(
        fetchCurrentProfile(client, { notifyOnUnauthorized: false }),
      ).rejects.toBeInstanceOf(ApiError);
      expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it("should_forward_abort_signal_when_fetching_current_profile", async () => {
      const controller = new AbortController();
      const { client, mockFetch } = createTestClient({
        token: "active-jwt-token",
        response: createJsonResponse(createUserProfile()),
      });

      await fetchCurrentProfile(client, { signal: controller.signal });

      expect(getFirstFetchCall(mockFetch).init?.signal).toBe(controller.signal);
    });
  });
});

interface TestClientOptions {
  readonly token?: string | null;
  readonly onUnauthorized?: () => void;
  readonly response?: Response;
}

function createTestClient(options: TestClientOptions = {}) {
  const mockFetch = vi
    .fn<typeof fetch>()
    .mockResolvedValue(options.response ?? createJsonResponse({}));
  const client = new ApiClient({
    baseUrl: "https://api.example.com",
    getToken: () => options.token ?? null,
    onUnauthorized: options.onUnauthorized,
    fetchImpl: mockFetch,
  });

  return { client, mockFetch };
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function getFirstFetchCall(mockFetch: ReturnType<typeof vi.fn<typeof fetch>>) {
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, init] = mockFetch.mock.calls[0] ?? [];
  if (!(init?.headers instanceof Headers)) {
    throw new Error("Expected fetch RequestInit.headers to be a Headers instance.");
  }
  return { url, init, headers: init.headers };
}

function createUserProfile(): UserProfileResponse {
  return {
    user_id: "u-1",
    email: "player@example.com",
    display_name: "Alice",
    is_admin: false,
    created_at: "2026-01-01T00:00:00Z",
  };
}

function createSessionResponse(): AuthSessionResponse {
  return {
    access_token: "signed-jwt-token",
    token_type: "bearer",
    expires_in: 3600,
    user: createUserProfile(),
  };
}
