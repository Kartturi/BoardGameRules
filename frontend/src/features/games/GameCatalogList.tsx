import { Link } from "react-router-dom";

import type { GameSummaryResponse } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { SourceBadge } from "../../components/SourceBadge";
import { hasMoreCatalogGames, toSafeCoverImageDataUrl } from "./gameHelpers";

export interface GameCatalogListProps {
  readonly games: readonly GameSummaryResponse[];
  readonly total: number;
  readonly query: string;
  readonly isLoading: boolean;
  readonly isLoadingMore: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onLoadMore: () => void;
}

export function GameCatalogList({
  games,
  total,
  query,
  isLoading,
  isLoadingMore,
  error,
  onRetry,
  onLoadMore,
}: GameCatalogListProps) {
  if (isLoading && games.length === 0) {
    return <LoadingSpinner label="Loading game catalog..." />;
  }

  if (error && games.length === 0) {
    return <ErrorBanner title="Failed to load games" message={error} onRetry={onRetry} />;
  }

  if (games.length === 0) {
    return <EmptyCatalogState query={query} />;
  }

  const showLoadMore = hasMoreCatalogGames(games.length, total);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>
          Showing {games.length} of {total} {total === 1 ? "game" : "games"}
        </span>
        {isLoading ? <span>Updating...</span> : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {games.map((game) => (
          <GameCatalogCard key={game.manual_id} game={game} />
        ))}
      </div>

      {error ? <ErrorBanner message={error} onRetry={onLoadMore} /> : null}

      {showLoadMore ? (
        <div className="flex justify-center pt-2">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isLoadingMore ? "Loading more..." : "Load more"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function GameCatalogCard({ game }: { readonly game: GameSummaryResponse }) {
  const safeCoverUrl = toSafeCoverImageDataUrl(game.cover_image_data_url);

  return (
    <article className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-200">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2.5">
          <SourceBadge source={game.source} isVerified={game.is_verified} />
          <div>
            <h2 className="text-base font-bold text-slate-900">{game.game_title}</h2>
            <p className="mt-0.5 text-xs text-slate-500">{game.edition}</p>
          </div>
        </div>

        {safeCoverUrl ? (
          <img
            src={safeCoverUrl}
            alt={`${game.game_title} rulebook cover`}
            loading="lazy"
            className="h-24 w-16 shrink-0 rounded-lg border border-slate-200 object-cover object-top shadow-2xs"
          />
        ) : null}
      </div>

      <Link
        to={`/games/${encodeURIComponent(game.game_id)}`}
        className="inline-flex items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
      >
        Open Rules
      </Link>
    </article>
  );
}

function EmptyCatalogState({ query }: { readonly query: string }) {
  const trimmedQuery = query.trim();
  const message =
    trimmedQuery.length > 0
      ? `No indexed games matched "${trimmedQuery}". Use Resolve Rules above to fetch it.`
      : "No rulebooks in the library yet. Enter a board game above to resolve its rules.";

  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
      {message}
    </div>
  );
}
