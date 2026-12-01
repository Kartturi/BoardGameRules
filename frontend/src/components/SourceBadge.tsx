import type { ManualSource } from "../api/types";
import { formatSourceLabel } from "../features/games/gameHelpers";

export interface SourceBadgeProps {
  readonly source: ManualSource;
  readonly isVerified: boolean;
  readonly fromCache?: boolean;
}

export function SourceBadge({ source, isVerified, fromCache = false }: SourceBadgeProps) {
  const badgeStyle = resolveBadgeStyle(source, isVerified);
  const label = formatSourceLabel(source, isVerified);

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeStyle}`}
      >
        {label}
      </span>
      {fromCache ? (
        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
          Cached
        </span>
      ) : null}
    </span>
  );
}

function resolveBadgeStyle(source: ManualSource, isVerified: boolean): string {
  if (source === "ai_generated" || !isVerified) {
    return "border-amber-200 bg-amber-50 text-amber-800";
  }
  return VERIFIED_SOURCE_STYLES[source];
}

const VERIFIED_SOURCE_STYLES: Record<Exclude<ManualSource, "ai_generated">, string> = {
  manual_pdf: "border-emerald-200 bg-emerald-50 text-emerald-800",
  internet_api: "border-sky-200 bg-sky-50 text-sky-800",
};
