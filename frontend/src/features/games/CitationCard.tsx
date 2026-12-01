import { useState } from "react";

export interface CitationCardProps {
  readonly label: string;
  readonly text: string | null;
}

export function CitationCard({ label, text }: CitationCardProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const excerptText = text?.trim() ?? "";

  if (excerptText.length === 0) {
    return (
      <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
        {label}
      </span>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((previous) => !previous)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs font-semibold text-slate-800 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
      >
        <span>{label}</span>
        <span className="shrink-0 font-medium text-indigo-600">
          {isExpanded ? "Hide excerpt" : "Show excerpt"}
        </span>
      </button>

      {isExpanded ? (
        <div className="border-t border-slate-200 bg-white px-3.5 py-3 text-xs leading-relaxed whitespace-pre-line text-slate-700">
          {excerptText}
        </div>
      ) : null}
    </div>
  );
}
