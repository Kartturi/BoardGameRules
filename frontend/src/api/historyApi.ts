import type { ApiClient } from "./client";
import type { SavedUserEntryResponse, SaveUserEntryBody, UserHistoryListResponse } from "./types";

export function listHistory(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<UserHistoryListResponse> {
  return client.request<UserHistoryListResponse>("/api/v1/history", {
    method: "GET",
    signal,
  });
}

export function saveHistoryEntry(
  client: ApiClient,
  body: SaveUserEntryBody,
): Promise<SavedUserEntryResponse> {
  return client.request<SavedUserEntryResponse>("/api/v1/history", {
    method: "POST",
    body,
  });
}

export function deleteHistoryEntry(client: ApiClient, entryId: string): Promise<void> {
  return client.request<undefined>(`/api/v1/history/${encodeURIComponent(entryId)}`, {
    method: "DELETE",
  });
}
