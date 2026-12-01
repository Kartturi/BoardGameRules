import { type FormEvent, useEffect, useRef, useState } from "react";

import { formatErrorMessage, isAbortError } from "../../api/client";
import { resolveGameRules } from "../../api/gamesApi";
import type { ResolvedRulesResponse } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { MAX_GAME_TITLE_LENGTH } from "./gameHelpers";

export interface ResolveGameFormProps {
  readonly onResolved: (resolved: ResolvedRulesResponse) => void;
}

export function ResolveGameForm({ onResolved }: ResolveGameFormProps) {
  const { apiClient } = useAuth();
  const [gameTitle, setGameTitle] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedTitle = gameTitle.trim();
    if (isSubmitting || trimmedTitle.length === 0) {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    setIsSubmitting(true);

    try {
      const resolved = await resolveGameRules(apiClient, trimmedTitle, controller.signal);
      if (!controller.signal.aborted) {
        onResolved(resolved);
      }
    } catch (submitError) {
      if (!controller.signal.aborted && !isAbortError(submitError)) {
        setError(formatErrorMessage(submitError, "Unable to resolve rulebook for this game."));
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="space-y-1">
        <h1 className="text-xl font-bold tracking-tight text-slate-900">
          Find or resolve any board game
        </h1>
        <p className="text-sm text-slate-600">
          Search indexed manuals or enter a new game title to fetch and prepare its rules.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-4 flex flex-col gap-3 sm:flex-row"
      >
        <label htmlFor="resolve-game-title" className="sr-only">
          Board game title
        </label>
        <input
          id="resolve-game-title"
          type="text"
          required
          maxLength={MAX_GAME_TITLE_LENGTH}
          value={gameTitle}
          onChange={(event) => setGameTitle(event.target.value)}
          disabled={isSubmitting}
          placeholder="e.g., Catan, Brass: Birmingham, Wingspan..."
          className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
        />
        <button
          type="submit"
          disabled={isSubmitting || gameTitle.trim().length === 0}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSubmitting ? "Resolving..." : "Resolve Rules"}
        </button>
      </form>

      {isSubmitting ? (
        <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2">
          <LoadingSpinner label="Searching rulebooks and preparing rules..." />
        </div>
      ) : null}

      {error ? (
        <div className="mt-4">
          <ErrorBanner message={error} />
        </div>
      ) : null}
    </section>
  );
}
