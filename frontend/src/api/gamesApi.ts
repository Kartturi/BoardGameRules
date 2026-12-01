import type { ApiClient } from "./client";
import type {
  AskQuestionRequest,
  GameListResponse,
  GameManualResponse,
  GameSectionsResponse,
  QuickRecapRequest,
  QuickRecapResponse,
  ResolvedRulesResponse,
  ResolveRulesRequest,
  RuleAnswerResponse,
} from "./types";

const MAX_GAME_QUERY_LENGTH = 200;
const DEFAULT_RECAP_TOP_K = 8;
const DEFAULT_QA_TOP_K = 5;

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

export function generateQuickRecap(
  client: ApiClient,
  request: QuickRecapRequest,
  signal?: AbortSignal,
): Promise<QuickRecapResponse> {
  const body: QuickRecapRequest = {
    game_title: request.game_title.trim(),
    top_k: request.top_k ?? DEFAULT_RECAP_TOP_K,
  };
  return client.request<QuickRecapResponse>("/api/v1/games/recap", {
    method: "POST",
    body,
    signal,
  });
}

export function askGameQuestion(
  client: ApiClient,
  request: AskQuestionRequest,
  signal?: AbortSignal,
): Promise<RuleAnswerResponse> {
  const body: AskQuestionRequest = {
    game_title: request.game_title.trim(),
    question: request.question.trim(),
    top_k: request.top_k ?? DEFAULT_QA_TOP_K,
  };
  return client.request<RuleAnswerResponse>("/api/v1/games/ask", {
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
