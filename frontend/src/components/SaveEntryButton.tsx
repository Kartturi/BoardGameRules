import { useRef, useState } from "react";

import { formatErrorMessage } from "../api/client";
import type { SavedUserEntryResponse, SaveUserEntryBody } from "../api/types";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export interface SaveEntryButtonProps {
  readonly payload: SaveUserEntryBody | null;
  readonly onSave: (body: SaveUserEntryBody) => Promise<SavedUserEntryResponse>;
  readonly label?: string;
}

export function SaveEntryButton({
  payload,
  onSave,
  label = "Save to History",
}: SaveEntryButtonProps) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isSavingRef = useRef(false);

  const isDisabled = payload === null || status === "saving" || status === "saved";

  async function handleClick(): Promise<void> {
    if (!payload || isSavingRef.current || status === "saved") {
      return;
    }

    isSavingRef.current = true;
    setStatus("saving");
    setErrorMessage(null);

    try {
      await onSave(payload);
      setStatus("saved");
    } catch (saveError) {
      setStatus("error");
      setErrorMessage(formatErrorMessage(saveError, "Unable to save entry."));
    } finally {
      isSavingRef.current = false;
    }
  }

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => {
          void handleClick();
        }}
        disabled={isDisabled}
        className={resolveButtonStyle(status)}
      >
        {resolveButtonContent(status, label)}
      </button>

      {status === "error" && errorMessage ? (
        <span role="alert" className="text-xs font-medium text-red-700">
          {errorMessage}
        </span>
      ) : null}
    </div>
  );
}

function resolveButtonContent(status: SaveStatus, defaultLabel: string): string {
  switch (status) {
    case "saving":
      return "Saving...";
    case "saved":
      return "✓ Saved";
    case "error":
      return "Retry Save";
    case "idle":
      return defaultLabel;
  }
}

function resolveButtonStyle(status: SaveStatus): string {
  const base =
    "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-xs transition focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:cursor-not-allowed";

  if (status === "saved") {
    return `${base} border-emerald-200 bg-emerald-50 text-emerald-800`;
  }
  if (status === "error") {
    return `${base} border-red-300 bg-red-50 text-red-800 hover:bg-red-100`;
  }
  return `${base} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50`;
}
