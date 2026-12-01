export interface LoadingSpinnerProps {
  readonly label?: string;
  readonly fullScreen?: boolean;
}

export function LoadingSpinner({ label = "Loading...", fullScreen = false }: LoadingSpinnerProps) {
  const containerClass = fullScreen
    ? "flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-slate-600"
    : "flex items-center justify-center gap-3 py-8 text-slate-600";

  return (
    <div role="status" aria-live="polite" className={containerClass}>
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600"
      />
      <span className="text-sm font-medium">{label}</span>
    </div>
  );
}
