import { useCallback, useEffect, useState } from "react";

import { ApiError, formatErrorMessage, isAbortError } from "../../api/client";
import { getGameManual, getGameSections } from "../../api/gamesApi";
import type { GameManualResponse, RuleSectionResponse } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { type GameRouteState, isEphemeralAiFallback } from "./gameHelpers";

export interface GameWorkspaceState {
  readonly manual: GameManualResponse | null;
  readonly manualLoading: boolean;
  readonly manualError: string | null;
  readonly isNotFound: boolean;
  readonly isEphemeralFallback: boolean;
  readonly fromCache: boolean;
  readonly sections: readonly RuleSectionResponse[];
  readonly sectionsLoading: boolean;
  readonly sectionsError: string | null;
  readonly retry: () => void;
}

export function useGameWorkspace(
  gameId: string,
  initialState: GameRouteState | null,
): GameWorkspaceState {
  const { apiClient } = useAuth();
  const initialManual = resolveInitialManual(gameId, initialState);

  const [manual, setManual] = useState<GameManualResponse | null>(initialManual);
  const [manualLoading, setManualLoading] = useState(initialManual === null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [isNotFound, setIsNotFound] = useState(false);
  const [sections, setSections] = useState<readonly RuleSectionResponse[]>([]);
  const [sectionsLoading, setSectionsLoading] = useState(initialManual?.is_verified === true);
  const [sectionsError, setSectionsError] = useState<string | null>(null);
  const [reloadAttempt, setReloadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const cachedManual = resolveInitialManual(gameId, initialState);

    void loadWorkspaceData({
      apiClient,
      gameId,
      cachedManual,
      signal: controller.signal,
      onManualLoaded: (loadedManual) => {
        setManual(loadedManual);
        setManualLoading(false);
      },
      onManualNotFound: () => {
        setIsNotFound(true);
        setManualLoading(false);
      },
      onManualError: (message) => {
        setManualError(message);
        setManualLoading(false);
      },
      onSectionsStart: () => {
        setSectionsLoading(true);
        setSectionsError(null);
      },
      onSectionsLoaded: (loadedSections) => {
        setSections(loadedSections);
        setSectionsLoading(false);
      },
      onSectionsError: (message) => {
        setSectionsError(message);
        setSectionsLoading(false);
      },
    });

    return () => {
      controller.abort();
    };
  }, [apiClient, gameId, initialState, reloadAttempt]);

  const retry = useCallback(() => {
    setManualError(null);
    setIsNotFound(false);
    setManualLoading(resolveInitialManual(gameId, initialState) === null);
    setReloadAttempt((count) => count + 1);
  }, [gameId, initialState]);

  const fromCache = initialState?.fromCache === true;
  const isEphemeralFallback = manual !== null && isEphemeralAiFallback(manual, fromCache);

  return {
    manual,
    manualLoading,
    manualError,
    isNotFound,
    isEphemeralFallback,
    fromCache,
    sections,
    sectionsLoading,
    sectionsError,
    retry,
  };
}

function resolveInitialManual(
  gameId: string,
  initialState: GameRouteState | null,
): GameManualResponse | null {
  const candidate = initialState?.resolvedManual;
  if (!candidate || candidate.game_id !== gameId) {
    return null;
  }
  return candidate;
}

interface WorkspaceLoadCallbacks {
  readonly apiClient: ReturnType<typeof useAuth>["apiClient"];
  readonly gameId: string;
  readonly cachedManual: GameManualResponse | null;
  readonly signal: AbortSignal;
  readonly onManualLoaded: (manual: GameManualResponse) => void;
  readonly onManualNotFound: () => void;
  readonly onManualError: (message: string) => void;
  readonly onSectionsStart: () => void;
  readonly onSectionsLoaded: (sections: readonly RuleSectionResponse[]) => void;
  readonly onSectionsError: (message: string) => void;
}

async function loadWorkspaceData(params: WorkspaceLoadCallbacks): Promise<void> {
  let activeManual = params.cachedManual;

  if (!activeManual) {
    try {
      activeManual = await getGameManual(params.apiClient, params.gameId, params.signal);
    } catch (error) {
      if (params.signal.aborted || isAbortError(error)) {
        return;
      }
      if (error instanceof ApiError && error.status === 404) {
        params.onManualNotFound();
        return;
      }
      params.onManualError(formatErrorMessage(error, "Unable to load game manual."));
      return;
    }
  }

  if (params.signal.aborted) {
    return;
  }
  params.onManualLoaded(activeManual);

  if (!activeManual.is_verified) {
    return;
  }

  params.onSectionsStart();
  try {
    const response = await getGameSections(params.apiClient, params.gameId, params.signal);
    if (!params.signal.aborted) {
      params.onSectionsLoaded(response.sections);
    }
  } catch (error) {
    if (params.signal.aborted || isAbortError(error)) {
      return;
    }
    params.onSectionsError(formatErrorMessage(error, "Unable to load rulebook sections."));
  }
}
