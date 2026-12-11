import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "./client";
import { deleteHistoryEntry, listHistory, saveHistoryEntry } from "./historyApi";
import type { SaveUserEntryBody } from "./types";

describe("historyApi", () => {
  it("should_list_user_history_entries_from_history_endpoint", async () => {
    const controller = new AbortController();
    const { client, mockFetch } = createTestClient({
      responseBody: { entries: [] },
    });

    await listHistory(client, controller.signal);

    const { url, init, headers } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/history");
    expect(init?.method).toBe("GET");
    expect(init?.signal).toBe(controller.signal);
    expect(headers.get("Authorization")).toBe("Bearer active-jwt");
  });

  it("should_post_save_user_entry_body_to_history_endpoint", async () => {
    const payload: SaveUserEntryBody = {
      game_title: "Catan",
      entry_type: "qa_answer",
      prompt_or_heading: "How does the robber work?",
      content_markdown: "Move the robber when a 7 is rolled.",
      source: "manual_pdf",
    };
    const { client, mockFetch } = createTestClient({
      status: 201,
      responseBody: {
        entry_id: "e-1",
        game_id: "catan",
        ...payload,
        created_at: "2026-01-01T00:00:00Z",
      },
    });

    const saved = await saveHistoryEntry(client, payload);

    expect(saved.entry_id).toBe("e-1");
    const { url, init, headers } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/history");
    expect(init?.method).toBe("POST");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(init?.body).toBe(JSON.stringify(payload));
  });

  it("should_delete_history_entry_via_delete_endpoint_with_204_no_content", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const client = new ApiClient({
      baseUrl: "https://api.example.com",
      getToken: () => "active-jwt",
      fetchImpl: mockFetch,
    });

    await expect(deleteHistoryEntry(client, "entry/1")).resolves.toBeUndefined();

    const { url, init, headers } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/history/entry%2F1");
    expect(init?.method).toBe("DELETE");
    expect(headers.get("Authorization")).toBe("Bearer active-jwt");
  });
});

function createTestClient(options: { readonly responseBody: unknown; readonly status?: number }) {
  const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(options.responseBody), {
      status: options.status ?? 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const client = new ApiClient({
    baseUrl: "https://api.example.com",
    getToken: () => "active-jwt",
    fetchImpl: mockFetch,
  });

  return { client, mockFetch };
}

function getFirstFetchCall(mockFetch: ReturnType<typeof vi.fn<typeof fetch>>) {
  expect(mockFetch).toHaveBeenCalledTimes(1);
  const [url, init] = mockFetch.mock.calls[0] ?? [];
  if (!(init?.headers instanceof Headers)) {
    throw new Error("Expected fetch RequestInit.headers to be a Headers instance.");
  }
  return { url, init, headers: init.headers };
}
