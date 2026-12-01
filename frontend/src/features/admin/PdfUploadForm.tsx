import { type FormEvent, useEffect, useRef, useState } from "react";

import { isAbortError } from "../../api/client";
import { uploadManualPdf } from "../../api/adminApi";
import type { PendingPdfResponse } from "../../api/types";
import { useAuth } from "../../auth/authState";
import { ErrorBanner } from "../../components/ErrorBanner";
import {
  formatUploadErrorMessage,
  MAX_EDITION_LENGTH,
  MAX_GAME_TITLE_LENGTH,
  validatePdfUploadInput,
} from "./uploadValidation";

export interface PdfUploadFormProps {
  readonly onUploaded: (pending: PendingPdfResponse) => void;
}

export function PdfUploadForm({ onUploaded }: PdfUploadFormProps) {
  const { apiClient } = useAuth();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [gameTitle, setGameTitle] = useState("");
  const [edition, setEdition] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadedReceipt, setUploadedReceipt] = useState<PendingPdfResponse | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isUploading) {
      return;
    }

    const validationError = validatePdfUploadInput({
      file: selectedFile,
      gameTitle,
      edition,
    });
    if (validationError || !selectedFile) {
      setError(validationError ?? "Please select a PDF file to upload.");
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setError(null);
    setUploadedReceipt(null);
    setIsUploading(true);

    try {
      const pending = await uploadManualPdf(
        apiClient,
        { file: selectedFile, gameTitle, edition },
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }

      setSelectedFile(null);
      setGameTitle("");
      setEdition("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setUploadedReceipt(pending);
      onUploaded(pending);
    } catch (uploadError) {
      if (!controller.signal.aborted && !isAbortError(uploadError)) {
        setError(formatUploadErrorMessage(uploadError));
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsUploading(false);
      }
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="space-y-1">
        <h2 className="text-lg font-bold text-slate-900">Upload Official PDF Rulebook</h2>
        <p className="text-sm text-slate-600">
          Queue a verified PDF manual (up to 50 MB) for background parsing and vector indexing.
        </p>
      </div>

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        noValidate
        className="mt-5 space-y-4"
      >
        <div className="space-y-1.5">
          <label htmlFor="admin-pdf-file" className="block text-sm font-medium text-slate-700">
            PDF File
          </label>
          <input
            ref={fileInputRef}
            id="admin-pdf-file"
            type="file"
            accept=".pdf,application/pdf"
            disabled={isUploading}
            onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
            className="block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100 disabled:opacity-60"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="admin-game-title" className="block text-sm font-medium text-slate-700">
              Game Title
            </label>
            <input
              id="admin-game-title"
              type="text"
              required
              maxLength={MAX_GAME_TITLE_LENGTH}
              value={gameTitle}
              onChange={(event) => setGameTitle(event.target.value)}
              disabled={isUploading}
              placeholder="e.g., Catan"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="admin-game-edition"
              className="block text-sm font-medium text-slate-700"
            >
              Edition (optional)
            </label>
            <input
              id="admin-game-edition"
              type="text"
              maxLength={MAX_EDITION_LENGTH}
              value={edition}
              onChange={(event) => setEdition(event.target.value)}
              disabled={isUploading}
              placeholder="standard"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
            />
          </div>
        </div>

        <div>
          <button
            type="submit"
            disabled={isUploading}
            className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isUploading ? "Uploading..." : "Upload PDF"}
          </button>
        </div>
      </form>

      {error ? (
        <div className="mt-4">
          <ErrorBanner message={error} />
        </div>
      ) : null}

      {uploadedReceipt ? (
        <div
          role="status"
          className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          Queued <span className="font-semibold">{uploadedReceipt.game_title}</span> (ID:{" "}
          <span className="font-mono text-xs">{uploadedReceipt.pending_id}</span>, Key:{" "}
          <span className="font-mono text-xs">{uploadedReceipt.file_key}</span>).
        </div>
      ) : null}
    </section>
  );
}
