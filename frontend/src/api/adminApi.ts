import type { ApiClient } from "./client";
import type { PendingPdfListResponse, PendingPdfResponse } from "./types";

export interface UploadManualPdfInput {
  readonly file: File;
  readonly gameTitle: string;
  readonly edition?: string;
}

export function uploadManualPdf(
  client: ApiClient,
  input: UploadManualPdfInput,
  signal?: AbortSignal,
): Promise<PendingPdfResponse> {
  const formData = buildUploadFormData(input);
  return client.request<PendingPdfResponse>("/api/v1/admin/manuals/upload", {
    method: "POST",
    body: formData,
    signal,
  });
}

export function listPendingUploads(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<PendingPdfListResponse> {
  return client.request<PendingPdfListResponse>("/api/v1/admin/manuals/pending", {
    method: "GET",
    signal,
  });
}

function buildUploadFormData(input: UploadManualPdfInput): FormData {
  const formData = new FormData();
  formData.append("file", input.file);
  formData.append("game_title", input.gameTitle.trim());

  const trimmedEdition = input.edition?.trim() ?? "";
  if (trimmedEdition.length > 0) {
    formData.append("edition", trimmedEdition);
  }

  return formData;
}
