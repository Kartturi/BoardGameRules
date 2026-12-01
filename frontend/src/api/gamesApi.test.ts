import { describe, expect, it, vi } from "vitest";

import { ApiClient } from "./client";
import {
  askGameQuestion,
  generateQuickRecap,
  getGameManual,
  getGameSections,
  listGames,
  resolveGameRules,
} from "./gamesApi";

describe("gamesApi", () => {
  it("should_encode_query_and_pagination_params_when_listing_games", async () => {
    const { client, mockFetch } = createTestClient({
      responseBody: { games: [], total: 0, limit: 24, offset: 24 },
    });

    await listGames(client, { query: "  catan & knights ", limit: 24, offset: 24 });

    const { url, init, headers } = getFirstFetchCall(mockFetch);
    expect(url).toBe(
      "https://api.example.com/api/v1/games?query=catan+%26+knights&limit=24&offset=24",
    );
    expect(init?.method).toBe("GET");
    expect(headers.get("Authorization")).toBe("Bearer active-jwt");
  });

  it("should_omit_blank_query_and_cap_long_query_when_listing_games", async () => {
    const { client: blankClient, mockFetch: blankFetch } = createTestClient({
      responseBody: { games: [], total: 0, limit: 50, offset: 0 },
    });
    await listGames(blankClient, { query: "   " });
    expect(getFirstFetchCall(blankFetch).url).toBe("https://api.example.com/api/v1/games");

    const { client: longClient, mockFetch: longFetch } = createTestClient({
      responseBody: { games: [], total: 0, limit: 50, offset: 0 },
    });
    const overlongQuery = "a".repeat(250);
    await listGames(longClient, { query: overlongQuery });
    expect(getFirstFetchCall(longFetch).url).toBe(
      `https://api.example.com/api/v1/games?query=${"a".repeat(200)}`,
    );
  });

  it("should_url_encode_game_id_when_fetching_manual_and_sections", async () => {
    const { client: manualClient, mockFetch: manualFetch } = createTestClient({
      responseBody: { game_id: "brass/birmingham" },
    });
    await getGameManual(manualClient, "brass/birmingham");
    expect(getFirstFetchCall(manualFetch).url).toBe(
      "https://api.example.com/api/v1/games/brass%2Fbirmingham",
    );

    const { client: sectionsClient, mockFetch: sectionsFetch } = createTestClient({
      responseBody: { sections: [] },
    });
    await getGameSections(sectionsClient, "brass/birmingham");
    expect(getFirstFetchCall(sectionsFetch).url).toBe(
      "https://api.example.com/api/v1/games/brass%2Fbirmingham/sections",
    );
  });

  it("should_post_trimmed_game_title_when_resolving_rules", async () => {
    const controller = new AbortController();
    const { client, mockFetch } = createTestClient({
      responseBody: { manual: { game_id: "catan" }, from_cache: true },
    });

    await resolveGameRules(client, "  Catan  ", controller.signal);

    const { url, init } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/games/resolve");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ game_title: "Catan" }));
    expect(init?.signal).toBe(controller.signal);
  });

  it("should_post_game_title_and_default_top_k_when_generating_quick_recap", async () => {
    const controller = new AbortController();
    const { client, mockFetch } = createTestClient({
      responseBody: { game_title: "Catan", goal: "Reach 10 VP." },
    });

    await generateQuickRecap(client, { game_title: "  Catan  " }, controller.signal);

    const { url, init } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/games/recap");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ game_title: "Catan", top_k: 8 }));
    expect(init?.signal).toBe(controller.signal);
  });

  it("should_post_trimmed_question_and_game_title_when_asking_rule_question", async () => {
    const controller = new AbortController();
    const { client, mockFetch } = createTestClient({
      responseBody: { game_id: "catan", answer_markdown: "Roll a 7." },
    });

    await askGameQuestion(
      client,
      { game_title: "  Catan ", question: "  What happens on a 7?  " },
      controller.signal,
    );

    const { url, init } = getFirstFetchCall(mockFetch);
    expect(url).toBe("https://api.example.com/api/v1/games/ask");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(
      JSON.stringify({
        game_title: "Catan",
        question: "What happens on a 7?",
        top_k: 5,
      }),
    );
    expect(init?.signal).toBe(controller.signal);
  });
});

function createTestClient(options: { readonly responseBody: unknown }) {
  const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(options.responseBody), {
      status: 200,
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
