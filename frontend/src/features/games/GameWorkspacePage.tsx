import { useCallback } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";

import { saveHistoryEntry } from "../../api/historyApi";
import type { SaveUserEntryBody } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { SaveEntryButton } from "../../components/SaveEntryButton";
import type { GameRouteState } from "./gameHelpers";
import { QuickRecapPanel } from "./QuickRecapPanel";
import { RuleQaPanel } from "./RuleQaPanel";
import { RuleReaderPanel } from "./RuleReaderPanel";
import {
  buildFullRulesSavePayload,
  buildQaSavePayload,
  buildRecapSavePayload,
} from "./savePayloadHelpers";
import { useGameWorkspace } from "./useGameWorkspace";
import { useQuickRecap } from "./useQuickRecap";
import { useRuleQa } from "./useRuleQa";

type WorkspaceTabId = "rules" | "recap" | "qa";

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
  const { apiClient } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const workspace = useGameWorkspace(gameId, initialState);
  const gameTitle = workspace.manual?.game_title ?? "";
  const quickRecap = useQuickRecap(apiClient, gameTitle);
  const ruleQa = useRuleQa(apiClient, gameTitle);
  const activeTab = parseWorkspaceTab(searchParams.get("tab"));

  const handleSelectTab = useCallback(
    (nextTab: WorkspaceTabId) => {
      const nextParams = new URLSearchParams(searchParams);
      if (nextTab === "rules") {
        nextParams.delete("tab");
      } else {
        nextParams.set("tab", nextTab);
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSaveEntry = useCallback(
    (body: SaveUserEntryBody) => saveHistoryEntry(apiClient, body),
    [apiClient],
  );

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

      <WorkspaceBody
        workspace={workspace}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        quickRecap={quickRecap}
        ruleQa={ruleQa}
        onSaveEntry={handleSaveEntry}
      />
    </div>
  );
}

interface WorkspaceBodyProps {
  readonly workspace: ReturnType<typeof useGameWorkspace>;
  readonly activeTab: WorkspaceTabId;
  readonly onSelectTab: (tab: WorkspaceTabId) => void;
  readonly quickRecap: ReturnType<typeof useQuickRecap>;
  readonly ruleQa: ReturnType<typeof useRuleQa>;
  readonly onSaveEntry: (body: SaveUserEntryBody) => ReturnType<typeof saveHistoryEntry>;
}

function WorkspaceBody({
  workspace,
  activeTab,
  onSelectTab,
  quickRecap,
  ruleQa,
  onSaveEntry,
}: WorkspaceBodyProps) {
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

  const activeManual = workspace.manual;

  return (
    <div className="space-y-5">
      {workspace.isEphemeralFallback ? (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          AI-generated fallback preview — save it to your History if you want to keep it after
          refreshing.
        </div>
      ) : null}

      <WorkspaceTabBar
        activeTab={activeTab}
        qaCount={ruleQa.entries.length}
        onSelectTab={onSelectTab}
      />

      <div role="tabpanel" id={`panel-${activeTab}`} aria-labelledby={`tab-${activeTab}`}>
        {activeTab === "rules" ? (
          <RuleReaderPanel
            manual={activeManual}
            sections={workspace.sections}
            sectionsLoading={workspace.sectionsLoading}
            sectionsError={workspace.sectionsError}
            fromCache={workspace.fromCache}
            headerAction={
              <SaveEntryButton
                payload={buildFullRulesSavePayload(activeManual, workspace.sections)}
                onSave={onSaveEntry}
              />
            }
          />
        ) : null}

        {activeTab === "recap" ? (
          <QuickRecapPanel
            manual={activeManual}
            sections={workspace.sections}
            recap={quickRecap.recap}
            isLoading={quickRecap.isLoading}
            error={quickRecap.error}
            onGenerate={quickRecap.generateRecap}
            renderHeaderAction={(recap) => (
              <SaveEntryButton
                key={recap.markdown}
                payload={buildRecapSavePayload(activeManual, recap)}
                onSave={onSaveEntry}
              />
            )}
          />
        ) : null}

        {activeTab === "qa" ? (
          <RuleQaPanel
            gameTitle={activeManual.game_title}
            entries={ruleQa.entries}
            isSubmitting={ruleQa.isSubmitting}
            error={ruleQa.error}
            onAsk={ruleQa.askQuestion}
            renderAnswerAction={(answer) => (
              <SaveEntryButton
                payload={buildQaSavePayload(activeManual.game_title, answer)}
                onSave={onSaveEntry}
              />
            )}
          />
        ) : null}
      </div>
    </div>
  );
}

interface WorkspaceTabBarProps {
  readonly activeTab: WorkspaceTabId;
  readonly qaCount: number;
  readonly onSelectTab: (tab: WorkspaceTabId) => void;
}

function WorkspaceTabBar({ activeTab, qaCount, onSelectTab }: WorkspaceTabBarProps) {
  return (
    <div
      role="tablist"
      aria-label="Game workspace views"
      className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs"
    >
      {WORKSPACE_TABS.map((tab) => {
        const isSelected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={isSelected}
            aria-controls={`panel-${tab.id}`}
            onClick={() => onSelectTab(tab.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
              isSelected
                ? "bg-indigo-600 text-white shadow-xs"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <span>{tab.label}</span>
            {tab.id === "qa" && qaCount > 0 ? (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  isSelected ? "bg-indigo-500 text-white" : "bg-slate-200 text-slate-700"
                }`}
              >
                {qaCount}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

const WORKSPACE_TABS: readonly { readonly id: WorkspaceTabId; readonly label: string }[] = [
  { id: "rules", label: "Rules" },
  { id: "recap", label: "Quick Recap" },
  { id: "qa", label: "Ask Q&A" },
];

function parseWorkspaceTab(rawTab: string | null): WorkspaceTabId {
  if (rawTab === "recap" || rawTab === "qa" || rawTab === "rules") {
    return rawTab;
  }
  return "rules";
}
