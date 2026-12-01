import { Link, useLocation, useParams } from "react-router-dom";

import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import type { GameRouteState } from "./gameHelpers";
import { RuleReaderPanel } from "./RuleReaderPanel";
import { useGameWorkspace } from "./useGameWorkspace";

export function GameWorkspacePage() {
  const { gameId = "" } = useParams();
  const location = useLocation();
  const routeState = (location.state as GameRouteState | null) ?? null;

  return <GameWorkspaceContent key={gameId} gameId={gameId} initialState={routeState} />;
}

interface GameWorkspaceContentProps {
  readonly gameId: string;
  readonly initialState: GameRouteState | null;
}

function GameWorkspaceContent({ gameId, initialState }: GameWorkspaceContentProps) {
  const workspace = useGameWorkspace(gameId, initialState);

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/games"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-800"
        >
          &larr; Back to Games
        </Link>
      </div>

      <WorkspaceBody workspace={workspace} />
    </div>
  );
}

function WorkspaceBody({ workspace }: { readonly workspace: ReturnType<typeof useGameWorkspace> }) {
  if (workspace.manualLoading) {
    return <LoadingSpinner label="Loading rulebook..." />;
  }

  if (workspace.isNotFound) {
    return (
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <h1 className="text-xl font-bold text-slate-900">Rulebook not found in library</h1>
        <p className="text-sm text-slate-600">
          This game is not saved in the catalog yet. Return to the library to search or resolve it.
        </p>
        <div>
          <Link
            to="/games"
            className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700"
          >
            Go to Game Library
          </Link>
        </div>
      </div>
    );
  }

  if (workspace.manualError || !workspace.manual) {
    return (
      <ErrorBanner
        title="Unable to load rulebook"
        message={workspace.manualError ?? "The requested rulebook could not be loaded."}
        onRetry={workspace.retry}
      />
    );
  }

  return (
    <div className="space-y-4">
      {workspace.isEphemeralFallback ? (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          AI-generated fallback preview — save it to your History if you want to keep it after
          refreshing.
        </div>
      ) : null}

      <RuleReaderPanel
        manual={workspace.manual}
        sections={workspace.sections}
        sectionsLoading={workspace.sectionsLoading}
        sectionsError={workspace.sectionsError}
        fromCache={workspace.fromCache}
      />
    </div>
  );
}
