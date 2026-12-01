import { useCallback, useEffect, useRef, useState } from "react";

import { type ApiClient, formatErrorMessage, isAbortError } from "../../api/client";
import { askGameQuestion } from "../../api/gamesApi";
import type { RuleAnswerResponse } from "../../api/types";

export interface QaThreadEntry {
  readonly id: string;
  readonly answer: RuleAnswerResponse;
}

export interface RuleQaState {
  readonly entries: readonly QaThreadEntry[];
  readonly isSubmitting: boolean;
  readonly error: string | null;
  readonly askQuestion: (question: string) => Promise<boolean>;
}

export function useRuleQa(apiClient: ApiClient, gameTitle: string): RuleQaState {
  const [entries, setEntries] = useState<readonly QaThreadEntry[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const isSubmittingRef = useRef(false);
  const nextEntryNumberRef = useRef(1);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const askQuestion = useCallback(
    async (rawQuestion: string): Promise<boolean> => {
      const trimmedQuestion = rawQuestion.trim();
      const trimmedTitle = gameTitle.trim();
      if (isSubmittingRef.current || trimmedQuestion.length === 0 || trimmedTitle.length === 0) {
        return false;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setError(null);

      try {
        const answer = await askGameQuestion(
          apiClient,
          { game_title: trimmedTitle, question: trimmedQuestion },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return false;
        }
        const entryId = `qa-${nextEntryNumberRef.current}`;
        nextEntryNumberRef.current += 1;
        setEntries((previous) => [...previous, { id: entryId, answer }]);
        return true;
      } catch (requestError) {
        if (!controller.signal.aborted && !isAbortError(requestError)) {
          setError(formatErrorMessage(requestError, "Unable to answer your rule question."));
        }
        return false;
      } finally {
        if (!controller.signal.aborted) {
          isSubmittingRef.current = false;
          setIsSubmitting(false);
        }
      }
    },
    [apiClient, gameTitle],
  );

  return {
    entries,
    isSubmitting,
    error,
    askQuestion,
  };
}
