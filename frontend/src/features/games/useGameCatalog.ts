import { useCallback, useEffect, useRef, useState } from "react";

import { formatErrorMessage, isAbortError } from "../../api/client";
import { listGames } from "../../api/gamesApi";
import type { GameSummaryResponse } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { CATALOG_PAGE_SIZE, hasMoreCatalogGames, SEARCH_DEBOUNCE_MS } from "./gameHelpers";

export interface GameCatalogState {
  readonly query: string;
  readonly setQuery: (nextQuery: string) => void;
  readonly games: readonly GameSummaryResponse[];
  readonly total: number;
  readonly isLoading: boolean;
  readonly isLoadingMore: boolean;
  readonly error: string | null;
  readonly loadMore: () => void;
  readonly retry: () => void;
}

export function useGameCatalog(): GameCatalogState {
  const { apiClient } = useAuth();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [games, setGames] = useState<readonly GameSummaryResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadAttempt, setReloadAttempt] = useState(0);

  const loadMoreControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [query]);

  useEffect(() => {
    loadMoreControllerRef.current?.abort();
    loadMoreControllerRef.current = null;
    setIsLoadingMore(false);

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    void listGames(apiClient, {
      query: debouncedQuery,
      limit: CATALOG_PAGE_SIZE,
      offset: 0,
      signal: controller.signal,
    })
      .then((response) => {
        if (controller.signal.aborted) {
          return;
        }
        setGames(response.games);
        setTotal(response.total);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted || isAbortError(loadError)) {
          return;
        }
        setError(formatErrorMessage(loadError, "Unable to load game catalog."));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [apiClient, debouncedQuery, reloadAttempt]);

  useEffect(() => {
    return () => {
      loadMoreControllerRef.current?.abort();
    };
  }, []);

  const loadMore = useCallback(() => {
    if (isLoading || isLoadingMore || !hasMoreCatalogGames(games.length, total)) {
      return;
    }

    loadMoreControllerRef.current?.abort();
    const controller = new AbortController();
    loadMoreControllerRef.current = controller;
    setIsLoadingMore(true);
    setError(null);

    void listGames(apiClient, {
      query: debouncedQuery,
      limit: CATALOG_PAGE_SIZE,
      offset: games.length,
      signal: controller.signal,
    })
      .then((response) => {
        if (controller.signal.aborted) {
          return;
        }
        setGames((previous) => [...previous, ...response.games]);
        setTotal(response.total);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted || isAbortError(loadError)) {
          return;
        }
        setError(formatErrorMessage(loadError, "Unable to load more games."));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingMore(false);
        }
      });
  }, [apiClient, debouncedQuery, games.length, isLoading, isLoadingMore, total]);

  const retry = useCallback(() => {
    setReloadAttempt((count) => count + 1);
  }, []);

  return {
    query,
    setQuery,
    games,
    total,
    isLoading,
    isLoadingMore,
    error,
    loadMore,
    retry,
  };
}
