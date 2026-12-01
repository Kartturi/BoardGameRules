import { ApiError, formatErrorMessage } from "../../api/client";

export const MAX_UPLOAD_PDF_BYTES = 50 * 1024 * 1024;
export const MAX_GAME_TITLE_LENGTH = 200;
export const MAX_EDITION_LENGTH = 100;

export interface PdfUploadValidationInput {
  readonly file: File | null;
  readonly gameTitle: string;
  readonly edition: string;
}

export function validatePdfUploadInput(input: PdfUploadValidationInput): string | null {
  const fileError = validatePdfFile(input.file);
  if (fileError) {
    return fileError;
  }

  const trimmedTitle = input.gameTitle.trim();
  if (trimmedTitle.length === 0) {
    return "Game title is required.";
  }
  if (trimmedTitle.length > MAX_GAME_TITLE_LENGTH) {
    return `Game title must be at most ${MAX_GAME_TITLE_LENGTH} characters.`;
  }

  if (input.edition.trim().length > MAX_EDITION_LENGTH) {
    return `Edition must be at most ${MAX_EDITION_LENGTH} characters.`;
  }

  return null;
}

export function formatUploadErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 413) {
    return "PDF exceeds the maximum allowed upload size.";
  }
  return formatErrorMessage(error, "Unable to upload PDF manual.");
}

function validatePdfFile(file: File | null): string | null {
  if (!file) {
    return "Please select a PDF file to upload.";
  }
  if (!file.name.trim().toLowerCase().endsWith(".pdf")) {
    return "Selected file must have a .pdf extension.";
  }
  if (file.size <= 0) {
    return "Selected PDF file is empty.";
  }
  if (file.size > MAX_UPLOAD_PDF_BYTES) {
    return "PDF exceeds the maximum allowed upload size (50 MB).";
  }
  return null;
}
