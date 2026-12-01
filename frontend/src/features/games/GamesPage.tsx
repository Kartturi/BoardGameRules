import { useNavigate } from "react-router-dom";

import type { ResolvedRulesResponse } from "../../api/types";
import { GameCatalogList } from "./GameCatalogList";
import { type GameRouteState, MAX_GAME_TITLE_LENGTH } from "./gameHelpers";
import { ResolveGameForm } from "./ResolveGameForm";
import { useGameCatalog } from "./useGameCatalog";

export function GamesPage() {
  const navigate = useNavigate();
  const catalog = useGameCatalog();

  function handleResolved(resolved: ResolvedRulesResponse): void {
    const routeState: GameRouteState = {
      resolvedManual: resolved.manual,
      fromCache: resolved.from_cache,
    };
    void navigate(`/games/${encodeURIComponent(resolved.manual.game_id)}`, {
      state: routeState,
    });
  }

  return (
    <div className="space-y-8">
      <ResolveGameForm onResolved={handleResolved} />

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-bold text-slate-900">Game Library</h2>
          <div className="w-full sm:w-72">
            <label htmlFor="catalog-search-input" className="sr-only">
              Search indexed games
            </label>
            <input
              id="catalog-search-input"
              type="search"
              maxLength={MAX_GAME_TITLE_LENGTH}
              value={catalog.query}
              onChange={(event) => catalog.setQuery(event.target.value)}
              placeholder="Search indexed games..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
          </div>
        </div>

        <GameCatalogList
          games={catalog.games}
          total={catalog.total}
          query={catalog.query}
          isLoading={catalog.isLoading}
          isLoadingMore={catalog.isLoadingMore}
          error={catalog.error}
          onRetry={catalog.retry}
          onLoadMore={catalog.loadMore}
        />
      </section>
    </div>
  );
}
