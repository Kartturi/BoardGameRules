import type { ApiClient } from "../api/client";
import type {
  GameListResponse,
  GameManualResponse,
  GameSectionsResponse,
  ResolvedRulesResponse,
  ResolveRulesRequest,
} from "./types";

const MAX_GAME_QUERY_LENGTH = 200;

export interface ListGamesParams {
  readonly query?: string;
  readonly limit?: number;
  readonly offset?: number;
  readonly signal?: AbortSignal;
}

export function listGames(
  client: ApiClient,
  params: ListGamesParams = {},
): Promise<GameListResponse> {
  return client.request<GameListResponse>(buildListGamesPath(params), {
    method: "GET",
    signal: params.signal,
  });
}

export function getGameManual(
  client: ApiClient,
  gameId: string,
  signal?: AbortSignal,
): Promise<GameManualResponse> {
  return client.request<GameManualResponse>(`/api/v1/games/${encodeURIComponent(gameId)}`, {
    method: "GET",
    signal,
  });
}

export function getGameSections(
  client: ApiClient,
  gameId: string,
  signal?: AbortSignal,
): Promise<GameSectionsResponse> {
  return client.request<GameSectionsResponse>(
    `/api/v1/games/${encodeURIComponent(gameId)}/sections`,
    {
      method: "GET",
      signal,
    },
  );
}

export function resolveGameRules(
  client: ApiClient,
  gameTitle: string,
  signal?: AbortSignal,
): Promise<ResolvedRulesResponse> {
  const body: ResolveRulesRequest = { game_title: gameTitle.trim() };
  return client.request<ResolvedRulesResponse>("/api/v1/games/resolve", {
    method: "POST",
    body,
    signal,
  });
}

function buildListGamesPath(params: ListGamesParams): string {
  const searchParams = new URLSearchParams();
  const trimmedQuery = params.query?.trim() ?? "";
  if (trimmedQuery.length > 0) {
    searchParams.set("query", trimmedQuery.slice(0, MAX_GAME_QUERY_LENGTH));
  }
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }
  if (params.offset !== undefined) {
    searchParams.set("offset", String(params.offset));
  }

  const queryString = searchParams.toString();
  return queryString.length > 0 ? `/api/v1/games?${queryString}` : "/api/v1/games";
}
