# Task 14a: Saved History Inline Q&A & Workspace Deep-Link

## Objective
Let players ask follow-up rule questions directly from Saved History without navigating back to the home page, and support deep-linking straight into a game's Q&A tab.

## Requirements
- Add an **"Ask Question"** toggle inside each `HistoryEntryCard` that lazy-mounts an inline `RuleQaPanel` (`compact` mode) with `SaveEntryButton`.
- Prepend newly saved inline Q&A answers to the `HistoryPage` list (deduplicated by `entry_id`).
- Add an **"Open Q&A"** link on each `HistoryEntryCard` pointing to `/games/:gameId?tab=qa`, and sync `GameWorkspacePage` tabs with `?tab=rules|recap|qa` via `useSearchParams` (`replace: true`).
- Replace hardcoded `id="qa-question-input"` in `RuleQaPanel` with React's `useId()` to prevent duplicate DOM IDs when multiple cards are open.
- Update default Gemini models from deprecated `gemini-2.5-flash` to `gemini-3.5-flash-lite` (with compatible `_build_thinking_config`) so live UI testing works.
- Cover all new behavior with frontend and backend unit tests.
