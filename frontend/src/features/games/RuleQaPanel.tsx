import { type FormEvent, type ReactNode, useId, useState } from "react";

import type { RuleAnswerResponse } from "../../api/types";
import { ErrorBanner } from "../../components/ErrorBanner";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { MarkdownContent } from "../../components/MarkdownContent";
import { SourceBadge } from "../../components/SourceBadge";
import { CitationCard } from "./CitationCard";
import { toCitationDisplay } from "./citationHelpers";
import type { QaThreadEntry } from "./useRuleQa";

const MAX_QUESTION_LENGTH = 2000;
const CHAR_COUNTER_THRESHOLD = 1600;

export interface RuleQaPanelProps {
  readonly gameTitle: string;
  readonly entries: readonly QaThreadEntry[];
  readonly isSubmitting: boolean;
  readonly error: string | null;
  readonly onAsk: (question: string) => Promise<boolean>;
  readonly renderAnswerAction?: (answer: RuleAnswerResponse) => ReactNode;
  readonly compact?: boolean;
}

export function RuleQaPanel({
  gameTitle,
  entries,
  isSubmitting,
  error,
  onAsk,
  renderAnswerAction,
  compact = false,
}: RuleQaPanelProps) {
  const questionInputId = useId();
  const [question, setQuestion] = useState("");
  const trimmedLength = question.trim().length;
  const showCharCounter = question.length >= CHAR_COUNTER_THRESHOLD;

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSubmitting || trimmedLength === 0) {
      return;
    }

    const succeeded = await onAsk(question);
    if (succeeded) {
      setQuestion("");
    }
  }

  return (
    <div className={compact ? "space-y-4" : "space-y-6"}>
      <section
        className={
          compact
            ? "rounded-xl border border-slate-200 bg-slate-50/70 p-4"
            : "rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
        }
      >
        <div className="space-y-1">
          {compact ? (
            <h3 className="text-sm font-bold text-slate-900">Ask a Rule Question</h3>
          ) : (
            <h2 className="text-xl font-bold text-slate-900">Ask a Rule Question</h2>
          )}
          <p className="text-sm text-slate-600">
            Ask specific questions about <span className="font-medium">{gameTitle}</span> and
            inspect quoted rulebook excerpts.
          </p>
        </div>

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="mt-4 space-y-3"
        >
          <div>
            <label htmlFor={questionInputId} className="sr-only">
              Rule question
            </label>
            <textarea
              id={questionInputId}
              rows={2}
              maxLength={MAX_QUESTION_LENGTH}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              disabled={isSubmitting}
              placeholder={`e.g., How does trading or tie-breaking work in ${gameTitle}?`}
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
            />
            {showCharCounter ? (
              <p className="mt-1 text-right text-xs text-slate-500">
                {question.length} / {MAX_QUESTION_LENGTH}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="submit"
              disabled={isSubmitting || trimmedLength === 0}
              className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? "Searching rulebook..." : "Ask Question"}
            </button>
          </div>
        </form>

        {isSubmitting ? (
          <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-2">
            <LoadingSpinner label="Searching rulebook..." />
          </div>
        ) : null}

        {error ? (
          <div className="mt-4">
            <ErrorBanner message={error} />
          </div>
        ) : null}
      </section>

      {entries.length === 0 && !isSubmitting ? (
        compact ? null : (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
            Ask any rulebook question above to start a Q&amp;A thread for {gameTitle}.
          </div>
        )
      ) : (
        <div className="space-y-4">
          {entries.map((entry) => (
            <QaAnswerCard
              key={entry.id}
              answer={entry.answer}
              action={renderAnswerAction?.(entry.answer)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function QaAnswerCard({
  answer,
  action,
}: {
  readonly answer: RuleAnswerResponse;
  readonly action?: ReactNode;
}) {
  const citationDisplays = answer.citations.map(toCitationDisplay);

  return (
    <article className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="space-y-2">
          <SourceBadge source={answer.source} isVerified={answer.is_verified} />
          <h3 className="text-base font-bold text-slate-900">{answer.question}</h3>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>

      {!answer.found_in_rules ? (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
        >
          Not explicitly covered in the indexed rulebook excerpts — showing an unofficial AI answer.
        </div>
      ) : null}

      <MarkdownContent content={answer.answer_markdown} />

      {citationDisplays.length > 0 ? (
        <div className="space-y-2 border-t border-slate-100 pt-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Sources ({citationDisplays.length})
          </h4>
          <div className="space-y-2">
            {citationDisplays.map((citation) => (
              <CitationCard key={citation.chunkId} label={citation.label} text={citation.text} />
            ))}
          </div>
        </div>
      ) : null}
    </article>
  );
}
