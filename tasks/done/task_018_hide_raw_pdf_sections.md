# Task 18: Hide Raw Indexed Rulebook Sections on Rules Tab

## Objective
Hide the raw, unformatted `Indexed Rulebook Sections` list from the frontend **Rules** tab so users only see the clean **Rules Summary** (or a helpful status notice pointing to **Quick Recap**, **Ask Q&A**, and the original PDF link when no summary is available).

## Requirements
- Update `frontend/src/features/games/RuleReaderPanel.tsx` to remove `SectionsDirectory` / `SectionCard` and render `MissingSummaryNotice` when `summary_markdown` is empty.
- Update `frontend/src/features/games/GameWorkspacePage.test.tsx` to verify raw indexed chunks stay hidden while the AI-readiness notice appears when `summary_markdown` is empty.
- Update `frontend/src/features/games/useRuleQa.ts` and `RuleQaPanel.test.tsx` so newly asked questions prepend at the top of the Q&A thread.
- Verify `npm run format:check`, `npm run typecheck`, `npm run lint`, `npm run test -- --run`, and `npm run build` pass.
