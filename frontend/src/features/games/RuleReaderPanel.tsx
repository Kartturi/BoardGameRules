import type { ReactNode } from "react";

import type { GameManualResponse, RuleSectionResponse } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { MarkdownContent } from "../../components/MarkdownContent";
import { SourceBadge } from "../../components/SourceBadge";
import { toSafeCoverImageDataUrl, toSafeHttpUrl } from "./gameHelpers";

export interface RuleReaderPanelProps {
  readonly manual: GameManualResponse;
  readonly sections: readonly RuleSectionResponse[];
  readonly sectionsLoading: boolean;
  readonly sectionsError: string | null;
  readonly fromCache?: boolean;
  readonly headerAction?: ReactNode;
}

export function RuleReaderPanel({
  manual,
  sections,
  sectionsLoading,
  sectionsError,
  fromCache = false,
  headerAction,
}: RuleReaderPanelProps) {
  const safeSourceUrl = toSafeHttpUrl(manual.source_url_or_path);
  const safeCoverUrl = toSafeCoverImageDataUrl(manual.cover_image_data_url);
  const hasSummary = manual.summary_markdown.trim().length > 0;

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            {safeCoverUrl ? (
              <img
                src={safeCoverUrl}
                alt={`${manual.game_title} rulebook cover`}
                className="h-28 w-20 shrink-0 rounded-xl border border-slate-200 object-cover object-top shadow-xs"
              />
            ) : null}
            <div className="space-y-2">
              <SourceBadge
                source={manual.source}
                isVerified={manual.is_verified}
                fromCache={fromCache}
              />
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {manual.game_title}
              </h1>
              <p className="text-sm text-slate-600">{manual.edition}</p>
              <SourceMetadata sourceValue={manual.source_url_or_path} safeUrl={safeSourceUrl} />
            </div>
          </div>
          {headerAction ? <div className="shrink-0">{headerAction}</div> : null}
        </div>
      </header>

      {hasSummary ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="mb-3 text-lg font-bold text-slate-900">Rules Summary</h2>
          <MarkdownContent content={manual.summary_markdown} />
        </section>
      ) : (
        <MissingSummaryNotice
          sectionsCount={sections.length}
          sectionsLoading={sectionsLoading}
          sectionsError={sectionsError}
          hasSourceLink={safeSourceUrl !== null}
        />
      )}
    </div>
  );
}

function MissingSummaryNotice({
  sectionsCount,
  sectionsLoading,
  sectionsError,
  hasSourceLink,
}: {
  readonly sectionsCount: number;
  readonly sectionsLoading: boolean;
  readonly sectionsError: string | null;
  readonly hasSourceLink: boolean;
}) {
  if (sectionsLoading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <LoadingSpinner label="Checking indexed rulebook..." />
      </section>
    );
  }

  if (sectionsError) {
    return <ErrorBanner title="Could not load rulebook status" message={sectionsError} />;
  }

  if (sectionsCount > 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-xs">
        <p className="font-semibold text-slate-900">
          Official rulebook is indexed and ready for AI assistance.
        </p>
        <p className="mt-1 text-slate-600">
          Use <span className="font-medium text-slate-800">Quick Recap</span> for a clean overview
          or <span className="font-medium text-slate-800">Ask Q&amp;A</span> for cited rule answers
          {hasSourceLink ? ", or open the original PDF link above." : "."}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
      No rules summary is available for this manual yet.
    </div>
  );
}

function SourceMetadata({
  sourceValue,
  safeUrl,
}: {
  readonly sourceValue: string | null;
  readonly safeUrl: string | null;
}) {
  if (safeUrl) {
    return (
      <p className="text-xs text-slate-600">
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-800"
        >
          View original source
        </a>
      </p>
    );
  }
  if (sourceValue && sourceValue.trim().length > 0) {
    return <p className="text-xs text-slate-500">Source reference: {sourceValue}</p>;
  }
  return null;
}
