import { describe, expect, it, vi } from "vitest";

import { ApiClient, ApiError, formatErrorMessage, normalizeBaseUrl } from "./client";

describe("ApiClient", () => {
  it("should_join_normalized_base_url_when_sending_request", async () => {
    const { client, mockFetch } = createTestClient({
      baseUrl: "https://api.example.com/",
      response: createJsonResponse({ status: "ok" }),
    });

    const result = await client.request<{ status: string }>("/api/v1/games/resolve");

    expect(result).toEqual({ status: "ok" });
    expect(getFirstFetchCall(mockFetch).url).toBe("https://api.example.com/api/v1/games/resolve");
  });

  it("should_attach_bearer_token_when_token_is_present", async () => {
    const { client, mockFetch } = createTestClient({ token: "jwt-token-123" });

    await client.request("/api/v1/games");

    const { headers } = getFirstFetchCall(mockFetch);
    expect(headers.get("Authorization")).toBe("Bearer jwt-token-123");
  });

  it("should_serialize_json_body_with_content_type_when_sending_object_body", async () => {
    const { client, mockFetch } = createTestClient();

    await client.request("/api/v1/games/resolve", {
      method: "POST",
      body: { game_title: "Catan" },
    });

    const { init, headers } = getFirstFetchCall(mockFetch);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(init?.body).toBe(JSON.stringify({ game_title: "Catan" }));
  });

  it("should_omit_content_type_header_when_request_body_is_form_data", async () => {
    const { client, mockFetch } = createTestClient({ token: "admin-token" });
    const formData = new FormData();
    formData.append("game_title", "Catan");

    await client.request("/api/v1/admin/manuals/upload", {
      method: "POST",
      body: formData,
    });

    const { init, headers } = getFirstFetchCall(mockFetch);
    expect(headers.get("Authorization")).toBe("Bearer admin-token");
    expect(headers.has("Content-Type")).toBe(false);
    expect(init?.body).toBe(formData);
  });

  it("should_omit_authorization_header_when_sending_public_request", async () => {
    const { client, mockFetch } = createTestClient({
      token: "existing-token",
      response: createJsonResponse({ auth_mode: "dev_local", google_client_id: null }),
    });

    await client.requestPublic("/api/v1/auth/config");

    const { headers } = getFirstFetchCall(mockFetch);
    expect(headers.has("Authorization")).toBe(false);
  });

  it("should_parse_string_detail_when_backend_returns_domain_error", async () => {
    const { client } = createTestClient({
      response: createJsonResponse({ detail: "Manual not found." }, 404),
    });

    await expectApiError(client.request("/api/v1/games/unknown"), {
      status: 404,
      detail: "Manual not found.",
    });
  });

  it("should_parse_pydantic_validation_error_array_when_backend_returns_422", async () => {
    const { client } = createTestClient({
      response: createJsonResponse(
        {
          detail: [
            { loc: ["body", "game_title"], msg: "String should have at least 1 character" },
            { loc: ["body", "question"], msg: "Field required" },
          ],
        },
        422,
      ),
    });

    await expectApiError(client.request("/api/v1/games/ask", { method: "POST" }), {
      status: 422,
      detail: "game_title: String should have at least 1 character; question: Field required",
    });
  });

  it("should_fall_back_to_status_message_when_error_response_is_non_json_html", async () => {
    const { client } = createTestClient({
      response: createHtmlResponse("<html><body>502 Bad Gateway</body></html>", 502),
    });

    await expectApiError(client.request("/api/v1/games"), {
      status: 502,
      detail: "Request failed with status 502.",
    });
  });

  it("should_invoke_on_unauthorized_callback_when_authenticated_request_returns_401", async () => {
    const onUnauthorized = vi.fn();
    const { client } = createTestClient({
      token: "expired-token",
      onUnauthorized,
      response: createJsonResponse({ detail: "Session expired" }, 401),
    });

    await expectApiError(client.request("/api/v1/games"), {
      status: 401,
      detail: "Session expired",
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("should_not_invoke_on_unauthorized_callback_when_public_request_returns_401", async () => {
    const onUnauthorized = vi.fn();
    const { client } = createTestClient({
      onUnauthorized,
      response: createJsonResponse({ detail: "Invalid Google ID token" }, 401),
    });

    await expectApiError(
      client.requestPublic("/api/v1/auth/google", {
        method: "POST",
        body: { id_token: "bad" },
      }),
      {
        status: 401,
        detail: "Invalid Google ID token",
      },
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("should_not_invoke_on_unauthorized_callback_when_notify_on_unauthorized_is_false", async () => {
    const onUnauthorized = vi.fn();
    const { client } = createTestClient({
      token: "stale-token",
      onUnauthorized,
      response: createJsonResponse({ detail: "Token expired" }, 401),
    });

    await expectApiError(client.request("/api/v1/auth/me", { notifyOnUnauthorized: false }), {
      status: 401,
      detail: "Token expired",
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("should_rethrow_abort_error_without_wrapping_when_signal_is_aborted", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const { client } = createTestClient({ rejectedError: abortError });

    await expect(client.request("/api/v1/games")).rejects.toBe(abortError);
  });

  it("should_wrap_network_failure_as_client_api_error_when_fetch_rejects", async () => {
    const { client } = createTestClient({ rejectedError: new TypeError("Failed to fetch") });

    await expectApiError(client.request("/api/v1/games"), {
      status: 0,
      detail: "Unable to reach the server. Please check your connection.",
    });
  });

  it("should_shield_raw_syntax_error_when_2xx_response_is_non_json_html", async () => {
    const { client } = createTestClient({
      response: createHtmlResponse("<!doctype html><html><body>SPA Fallback</body></html>", 200),
    });

    await expectApiError(client.request("/api/v1/games"), {
      status: 200,
      detail: "Server returned an unexpected response.",
    });
  });

  it.each(["//evil.example/steal", "https://evil.example/steal"])(
    "should_reject_unsafe_request_path_when_given_%s",
    async (unsafePath) => {
      const { client, mockFetch } = createTestClient({ token: "secret-token" });

      await expectApiError(client.request(unsafePath), {
        status: 0,
        detail: "Invalid API request path.",
      });
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );
});

describe("normalizeBaseUrl", () => {
  it("should_strip_trailing_slashes_when_normalizing_base_url", () => {
    expect(normalizeBaseUrl("https://api.example.com///")).toBe("https://api.example.com");
    expect(normalizeBaseUrl("   ")).toBe("");
  });
});

describe("formatErrorMessage", () => {
  it("should_return_detail_when_error_is_api_error", () => {
    const error = new ApiError(404, "Manual not found.");

    expect(formatErrorMessage(error)).toBe("Manual not found.");
  });

  it("should_return_message_when_error_is_standard_error", () => {
    const error = new Error("Request timed out.");

    expect(formatErrorMessage(error)).toBe("Request timed out.");
  });

  it.each([new Error("   "), "unexpected string", null])(
    "should_return_fallback_when_error_has_no_usable_message (%#)",
    (error) => {
      expect(formatErrorMessage(error, "Custom fallback.")).toBe("Custom fallback.");
    },
  );
});

interface TestClientOptions {
  readonly baseUrl?: string;
  readonly token?: string | null;
  readonly onUnauthorized?: () => void;
  readonly response?: Response;
  readonly rejectedError?: unknown;
}

function createTestClient(options: TestClientOptions = {}) {
  const mockFetch = vi.fn<typeof fetch>();
  if (options.rejectedError !== undefined) {
    mockFetch.mockRejectedValue(options.rejectedError);
  } else {
    mockFetch.mockResolvedValue(options.response ?? createJsonResponse({ ok: true }));
  }

  const client = new ApiClient({
    baseUrl: options.baseUrl ?? "",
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

function createHtmlResponse(html: string, status: number): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html" },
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

async function expectApiError(
  pendingRequest: Promise<unknown>,
  expected: {
    readonly status: number;
    readonly detail: string;
    readonly isUnauthorized?: boolean;
  },
): Promise<void> {
  try {
    await pendingRequest;
    expect.unreachable("Expected request to reject with ApiError.");
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: "ApiError",
      status: expected.status,
      detail: expected.detail,
      isUnauthorized: expected.isUnauthorized ?? expected.status === 401,
    });
  }
}
