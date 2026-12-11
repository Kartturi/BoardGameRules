# Task 19: Quick Delete for Saved History

## Objective
Allow authenticated users to quickly delete individual saved history entries from the Saved History page, with strict user-scoped tenant isolation across the API, orchestrator, and repository layers.

## Requirements
- Add `delete_history_entry(user_id: str, entry_id: str) -> bool` to `UserHistoryRepository`, `InMemoryUserHistoryRepository`, `MongoUserHistoryRepository`, and `MongoNoSqlRepository`, enforcing both `user_id` and `entry_id` at the query boundary.
- Add `delete_user_entry(user_id: str, entry_id: str)` to `RuleOrchestrator` with non-blank input validation and a domain not-found exception (`HistoryEntryNotFoundError` -> HTTP `404`) when no matching entry exists for that user.
- Add `DELETE /api/v1/history/{entry_id}` to the FastAPI history router, scoped to `current_user.user_id`.
- Extend `ApiClient` to support `"DELETE"` requests (and `204 No Content` or JSON responses) and add `deleteHistoryEntry(client, entryId)` to `frontend/src/api/historyApi.ts`.
- Add a quick delete button on each `HistoryEntryCard` in `HistoryPage`, removing the entry from state on success, showing a per-card pending state while deleting, and surfacing inline error feedback without losing existing entries on failure.
- Add unit and integration tests covering repository tenant isolation, orchestrator validation and not-found errors, API `200`/`204` and `404` responses, and frontend card/page delete interactions.
