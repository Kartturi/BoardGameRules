import { useCallback, useEffect, useRef, useState } from "react";

import { type ApiClient, formatErrorMessage, isAbortError } from "../../api/client";
import { generateQuickRecap } from "../../api/gamesApi";
import type { QuickRecapResponse } from "../../api/types";

export interface QuickRecapState {
  readonly recap: QuickRecapResponse | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly generateRecap: () => void;
}

export function useQuickRecap(apiClient: ApiClient, gameTitle: string): QuickRecapState {
  const [recap, setRecap] = useState<QuickRecapResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const isLoadingRef = useRef(false);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const generateRecap = useCallback(() => {
    const trimmedTitle = gameTitle.trim();
    if (isLoadingRef.current || trimmedTitle.length === 0) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    isLoadingRef.current = true;
    setIsLoading(true);
    setError(null);

    void generateQuickRecap(apiClient, { game_title: trimmedTitle }, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) {
          setRecap(response);
        }
      })
      .catch((requestError: unknown) => {
        if (controller.signal.aborted || isAbortError(requestError)) {
          return;
        }
        setError(formatErrorMessage(requestError, "Unable to generate quick recap."));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          isLoadingRef.current = false;
          setIsLoading(false);
        }
      });
  }, [apiClient, gameTitle]);

  return {
    recap,
    isLoading,
    error,
    generateRecap,
  };
}
