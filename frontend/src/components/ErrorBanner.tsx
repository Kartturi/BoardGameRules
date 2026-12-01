export interface ErrorBannerProps {
  readonly message: string;
  readonly title?: string;
  readonly onRetry?: () => void;
  readonly retryLabel?: string;
  readonly fullScreen?: boolean;
}

export function ErrorBanner({
  message,
  title,
  onRetry,
  retryLabel = "Try again",
  fullScreen = false,
}: ErrorBannerProps) {
  const banner = (
    <div
      role="alert"
      className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          {title ? <p className="font-semibold text-red-950">{title}</p> : null}
          <p>{message}</p>
        </div>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 transition hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500"
          >
            {retryLabel}
          </button>
        ) : null}
      </div>
    </div>
  );

  if (!fullScreen) {
    return banner;
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md">{banner}</div>
    </div>
  );
}
