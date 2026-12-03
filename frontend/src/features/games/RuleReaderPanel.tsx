import { type ReactNode, useState } from "react";

import type { GameManualResponse, RuleSectionResponse } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { MarkdownContent } from "../../components/MarkdownContent";
import { SourceBadge } from "../../components/SourceBadge";
import {
  countRemainingSections,
  filterRuleSections,
  getVisibleSections,
  toSafeCoverImageDataUrl,
  toSafeHttpUrl,
  VISIBLE_SECTIONS_STEP,
} from "./gameHelpers";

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
  const [sectionQuery, setSectionQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(VISIBLE_SECTIONS_STEP);

  const safeSourceUrl = toSafeHttpUrl(manual.source_url_or_path);
  const safeCoverUrl = toSafeCoverImageDataUrl(manual.cover_image_data_url);
  const hasSummary = manual.summary_markdown.trim().length > 0;
  const filteredSections = filterRuleSections(sections, sectionQuery);
  const visibleSections = getVisibleSections(filteredSections, visibleCount);
  const remainingSections = countRemainingSections(filteredSections.length, visibleSections.length);

  function handleSectionFilterChange(nextQuery: string): void {
    setSectionQuery(nextQuery);
    setVisibleCount(VISIBLE_SECTIONS_STEP);
  }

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
      ) : null}

      <SectionsDirectory
        sections={sections}
        filteredSections={filteredSections}
        visibleSections={visibleSections}
        remainingSections={remainingSections}
        sectionQuery={sectionQuery}
        sectionsLoading={sectionsLoading}
        sectionsError={sectionsError}
        onFilterChange={handleSectionFilterChange}
        onShowMore={() => setVisibleCount((count) => count + VISIBLE_SECTIONS_STEP)}
      />

      {!hasSummary && !sectionsLoading && !sectionsError && sections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          No summary or indexed rule sections are available for this manual yet.
        </div>
      ) : null}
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

interface SectionsDirectoryProps {
  readonly sections: readonly RuleSectionResponse[];
  readonly filteredSections: readonly RuleSectionResponse[];
  readonly visibleSections: readonly RuleSectionResponse[];
  readonly remainingSections: number;
  readonly sectionQuery: string;
  readonly sectionsLoading: boolean;
  readonly sectionsError: string | null;
  readonly onFilterChange: (nextQuery: string) => void;
  readonly onShowMore: () => void;
}

function SectionsDirectory({
  sections,
  filteredSections,
  visibleSections,
  remainingSections,
  sectionQuery,
  sectionsLoading,
  sectionsError,
  onFilterChange,
  onShowMore,
}: SectionsDirectoryProps) {
  if (sectionsLoading) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <LoadingSpinner label="Loading indexed rulebook sections..." />
      </section>
    );
  }

  if (sectionsError) {
    return <ErrorBanner title="Could not load rulebook sections" message={sectionsError} />;
  }

  if (sections.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-bold text-slate-900">
          Indexed Rulebook Sections ({filteredSections.length})
        </h2>
        <div className="w-full sm:w-72">
          <label htmlFor="section-filter-input" className="sr-only">
            Filter rulebook sections
          </label>
          <input
            id="section-filter-input"
            type="search"
            value={sectionQuery}
            onChange={(event) => onFilterChange(event.target.value)}
            placeholder="Filter rulebook sections..."
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
          />
        </div>
      </div>

      {filteredSections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
          No rulebook sections matched &ldquo;{sectionQuery.trim()}&rdquo;.
        </div>
      ) : (
        <div className="space-y-3">
          {visibleSections.map((section) => (
            <SectionCard key={section.chunk_id} section={section} />
          ))}

          {remainingSections > 0 ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onShowMore}
                className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                Show more sections ({remainingSections} remaining)
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SectionCard({ section }: { readonly section: RuleSectionResponse }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      {section.page_number !== null || section.section_title ? (
        <div className="mb-2.5 flex flex-wrap items-center gap-2">
          {section.page_number !== null ? (
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
              Page {section.page_number}
            </span>
          ) : null}
          {section.section_title ? (
            <h3 className="text-sm font-semibold text-slate-900">{section.section_title}</h3>
          ) : null}
        </div>
      ) : null}

      <MarkdownContent content={section.text} />
    </article>
  );
}
