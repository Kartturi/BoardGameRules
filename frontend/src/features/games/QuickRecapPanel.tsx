import { type ReactNode, useMemo } from "react";

import type { GameManualResponse, QuickRecapResponse, RuleSectionResponse } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { CitationCard } from "./CitationCard";
import { buildSectionMap, resolveCitedSections } from "./citationHelpers";

export interface QuickRecapPanelProps {
  readonly manual: GameManualResponse;
  readonly sections: readonly RuleSectionResponse[];
  readonly recap: QuickRecapResponse | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onGenerate: () => void;
  readonly renderHeaderAction?: (recap: QuickRecapResponse) => ReactNode;
}

export function QuickRecapPanel({
  manual,
  sections,
  recap,
  isLoading,
  error,
  onGenerate,
  renderHeaderAction,
}: QuickRecapPanelProps) {
  const sectionMap = useMemo(() => buildSectionMap(sections), [sections]);
  const resolvedCitations = useMemo(
    () => (recap ? resolveCitedSections(recap.cited_chunk_ids, sectionMap) : []),
    [recap, sectionMap],
  );

  if (!recap) {
    return (
      <InitialRecapView
        gameTitle={manual.game_title}
        isLoading={isLoading}
        error={error}
        onGenerate={onGenerate}
      />
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <GroundedStatusBadge isGrounded={recap.is_grounded} />
            <h2 className="text-xl font-bold text-slate-900">Quick Recap</h2>
            <p className="text-sm text-slate-600">
              60-second refresher for <span className="font-medium">{recap.game_title}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {renderHeaderAction?.(recap)}
            <button
              type="button"
              onClick={onGenerate}
              disabled={isLoading}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isLoading ? "Regenerating..." : "Regenerate"}
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2">
            <LoadingSpinner label="Refreshing quick recap..." />
          </div>
        ) : null}

        {error ? (
          <div className="mt-4">
            <ErrorBanner
              title="Could not refresh quick recap"
              message={error}
              onRetry={onGenerate}
            />
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h3 className="text-base font-bold text-slate-900">Goal</h3>
        <p className="mt-2 text-sm leading-6 text-slate-700">{recap.goal}</p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <RecapListCard title="Setup Highlights" items={recap.setup_highlights} ordered={false} />
        <RecapListCard title="Turn Summary" items={recap.turn_summary} ordered />
      </div>

      <RecapListCard
        title="Key Rules to Remember"
        items={recap.key_rules_to_remember}
        ordered={false}
      />

      {resolvedCitations.length > 0 ? (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h3 className="text-base font-bold text-slate-900">
            Referenced Rulebook Sections ({resolvedCitations.length})
          </h3>
          <div className="space-y-2">
            {resolvedCitations.map((citation) => (
              <CitationCard key={citation.chunkId} label={citation.label} text={citation.text} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

interface InitialRecapViewProps {
  readonly gameTitle: string;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly onGenerate: () => void;
}

function InitialRecapView({ gameTitle, isLoading, error, onGenerate }: InitialRecapViewProps) {
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="space-y-1.5">
        <h2 className="text-xl font-bold text-slate-900">Quick Recap for {gameTitle}</h2>
        <p className="text-sm text-slate-600">
          Get a structured 60-second refresher covering the goal, setup, turn order, and key rules.
        </p>
      </div>

      <div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={isLoading}
          className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isLoading ? "Generating..." : "Generate Quick Recap"}
        </button>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2">
          <LoadingSpinner label="Generating quick recap..." />
        </div>
      ) : null}

      {error ? (
        <ErrorBanner title="Could not generate quick recap" message={error} onRetry={onGenerate} />
      ) : null}
    </section>
  );
}

function GroundedStatusBadge({ isGrounded }: { readonly isGrounded: boolean }) {
  if (isGrounded) {
    return (
      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
        Grounded in Rulebook
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
      AI Summary · Not Grounded in Indexed PDF
    </span>
  );
}

function RecapListCard({
  title,
  items,
  ordered,
}: {
  readonly title: string;
  readonly items: readonly string[];
  readonly ordered: boolean;
}) {
  if (items.length === 0) {
    return null;
  }

  const ListTag = ordered ? "ol" : "ul";
  const listStyle = ordered ? "list-decimal" : "list-disc";

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <h3 className="text-base font-bold text-slate-900">{title}</h3>
      <ListTag className={`mt-3 space-y-2 pl-5 text-sm leading-6 text-slate-700 ${listStyle}`}>
        {items.map((item, index) => (
          <li key={`${title}-${index}`}>{item}</li>
        ))}
      </ListTag>
    </section>
  );
}
