# Task 10c: Quick Recap Generator & Interactive RAG Q&A with Citations

## Objective
Add the two core AI-powered assistant experiences inside the Game Workspace (`Rules` | `Quick Recap` | `Ask Q&A` tabs): an on-demand structured **Quick Recap** generator with human-readable rulebook citations, and an interactive **RAG Q&A** panel where players ask specific questions and inspect quoted rulebook page excerpts.

## Requirements
- Extend `frontend/src/api/gamesApi.ts` with `generateQuickRecap` (`POST /api/v1/games/recap`) and `askGameQuestion` (`POST /api/v1/games/ask`).
- Upgrade `GameWorkspacePage` with an accessible 3-tab switcher (`Rules` | `Quick Recap` | `Ask Q&A`) that preserves loaded recap & Q&A state while switching tabs within the same game, and resets cleanly when navigating to a different game (via `key={gameId}`).
- Build `QuickRecapPanel` displaying structured sections (`Goal`, `Setup Highlights`, `Turn Summary`, `Key Rules to Remember`), grounded vs ungrounded AI warning (`is_grounded`), human-readable cited sections cross-referenced against loaded rule sections, and an optional `headerAction` slot for Task 10d's `SaveEntryButton`.
- Build `RuleQaPanel` with a validated question input (`1..2000` chars), per-game Q&A conversation thread, safe Markdown answer rendering, clear notice when `found_in_rules === false`, source/verified badge, expandable `CitationCard` excerpts, and an optional `renderAnswerAction` slot for Task 10d's `SaveEntryButton`.

---

## Technical Implementation Plan (Ready for Step 5)

> **Prerequisite**: Task 10b (`feat/task-10b-game-catalog-and-rule-reader`) merged into `master`.
> **Branch**: `git checkout -b feat/task-10c-quick-recap-and-rag-qa` (from `master`)
> **Design Status**: Approved after Devil's Advocate review. Proceed directly to Step 5 (Implement & Verify), then Steps 6–9 (Three-Stage PR Review & Merge).

### 1. Directory & File Layout (`frontend/src/`)

```text
frontend/src/
├── api/
│   ├── gamesApi.ts                  # Add generateQuickRecap() and askGameQuestion()
│   └── gamesApi.test.ts             # Add tests for /recap and /ask
└── features/
    └── games/
        ├── citationHelpers.ts       # Pure helpers: buildSectionMap, resolveCitedSections, formatCitationLabel
        ├── useQuickRecap.ts         # Hook managing recap state, loading, error, AbortController, regenerate
        ├── useRuleQa.ts             # Hook managing per-game Q&A thread, pending submission, error, AbortController
        ├── GameWorkspacePage.tsx    # Upgrade with accessible 3-tab bar: Rules | Quick Recap | Ask Q&A
        ├── QuickRecapPanel.tsx      # On-demand recap generator + structured display + human-readable citations
        ├── RuleQaPanel.tsx          # Question form + Q&A thread + found_in_rules notice + CitationCard list
        ├── CitationCard.tsx         # Expandable quoted rulebook excerpt (page number, section title, text)
        ├── citationHelpers.test.ts
        ├── QuickRecapPanel.test.tsx
        └── RuleQaPanel.test.tsx
```

### 2. Exact Module Contracts & Edge Cases

#### A. `src/api/gamesApi.ts` Extensions
- `generateQuickRecap(client, request: QuickRecapRequest, signal?: AbortSignal): Promise<QuickRecapResponse>`
  - Calls `POST /api/v1/games/recap` with `{ game_title: request.game_title.trim(), top_k: request.top_k ?? 8 }`.
- `askGameQuestion(client, request: AskQuestionRequest, signal?: AbortSignal): Promise<RuleAnswerResponse>`
  - Calls `POST /api/v1/games/ask` with `{ game_title: request.game_title.trim(), question: request.question.trim(), top_k: request.top_k ?? 5 }`.

#### B. `src/features/games/citationHelpers.ts` (Pure Logic)
- `export interface ResolvedCitation`:
  ```ts
  export interface ResolvedCitation {
    readonly chunkId: string;
    readonly label: string; // e.g., "Page 4 — Combat Phase" or "Section: Setup" or fallback "Rule Excerpt #1"
    readonly pageNumber: number | null;
    readonly sectionTitle: string | null;
    readonly text: string | null;
  }
  ```
- `buildSectionMap(sections: readonly RuleSectionResponse[]): ReadonlyMap<string, RuleSectionResponse>`
- `resolveCitedSections(citedChunkIds: readonly string[], sectionMap: ReadonlyMap<string, RuleSectionResponse>): readonly ResolvedCitation[]`
  - Cross-references `QuickRecapResponse.cited_chunk_ids` against already-loaded `sections` so players see readable `"Page 4 — Setup"` badges with expandable excerpts instead of opaque UUIDs like `chunk-catan-0042`.
  - Gracefully falls back to `"Rule Excerpt #N"` if a chunk ID is not present in `sectionMap` (e.g., on an AI-fallback manual).
- `formatCitationLabel(pageNumber: number | null, sectionTitle: string | null, fallbackIndex: number): string`

#### C. `src/features/games/useQuickRecap.ts` & `QuickRecapPanel.tsx`
- Hook `useQuickRecap(apiClient, gameTitle)` keeps `{ recap, isLoading, error, generateRecap }` in state lifted into `GameWorkspaceContent` (keyed by `gameId`) so switching from `Quick Recap` -> `Rules` -> `Quick Recap` does **not** lose the generated recap or re-bill Gemini!
- Cancels any in-flight request via `AbortController` on unmount or game switch; prevents double-submission while `isLoading === true`.
- `QuickRecapPanelProps`:
  ```ts
  export interface QuickRecapPanelProps {
    readonly manual: GameManualResponse;
    readonly sections: readonly RuleSectionResponse[];
    readonly recap: QuickRecapResponse | null;
    readonly isLoading: boolean;
    readonly error: string | null;
    readonly onGenerate: () => void;
    readonly renderHeaderAction?: (recap: QuickRecapResponse) => ReactNode; // Extension slot for Task 10d!
  }
  ```
- UI states:
  - **Initial (empty)**: Concise explanation ("Get a structured 60-second refresher covering the goal, setup, turn order, and key rules") + primary `"Generate Quick Recap"` button.
  - **Loading**: Disabled button + `<LoadingSpinner label="Generating quick recap..." />`.
  - **Error**: `<ErrorBanner message={error} onRetry={onGenerate} />` (cleanly handles 502 when AI is unavailable).
  - **Loaded**:
    - Header with `"Quick Recap"` title, Grounded status badge:
      - `recap.is_grounded === true` -> green `"Grounded in Rulebook"` pill
      - `recap.is_grounded === false` -> amber `"AI Summary · Not Grounded in Indexed PDF"` warning pill
    - `"Regenerate"` button + `{renderHeaderAction?.(recap)}`.
    - Structured cards/sections:
      1. **Goal** (`recap.goal`)
      2. **Setup Highlights** (`recap.setup_highlights` bulleted list)
      3. **Turn Summary** (`recap.turn_summary` numbered list)
      4. **Key Rules to Remember** (`recap.key_rules_to_remember` bulleted list)
    - **Referenced Rulebook Sections**: When `recap.cited_chunk_ids.length > 0`, render resolved citations via `resolveCitedSections()` using `<CitationCard />` (or compact expandable chips when excerpt text exists).

#### D. `src/features/games/useRuleQa.ts`, `RuleQaPanel.tsx` & `CitationCard.tsx`
- Hook `useRuleQa(apiClient, gameTitle)` maintains:
  - `readonly entries: readonly QaThreadEntry[]` where each entry has `{ readonly id: string; readonly answer: RuleAnswerResponse }` (newest or chronological order — chronological with latest answer scrolled/visible, or newest-first; use **chronological** with clear visual separation between Q&A turns, keeping input pinned cleanly above or below).
  - `isSubmitting: boolean`, `error: string | null`, `askQuestion(question: string): Promise<boolean>`.
  - Aborts in-flight requests on unmount/game switch; ignores stale responses; clears the input only when submission succeeds so the user doesn't lose a long typed question if a 502 error happens.
- `RuleQaPanelProps`:
  ```ts
  export interface RuleQaPanelProps {
    readonly gameTitle: string;
    readonly entries: readonly QaThreadEntry[];
    readonly isSubmitting: boolean;
    readonly error: string | null;
    readonly onAsk: (question: string) => Promise<boolean>;
    readonly renderAnswerAction?: (answer: RuleAnswerResponse) => ReactNode; // Extension slot for Task 10d!
  }
  ```
- **Question Form Validation**:
  - Trim before submit; reject empty/whitespace-only input.
  - Enforce `maxLength={2000}` (matches `AskQuestionRequest.question` in `schemas.py:57`) with a live character counter shown when approaching the limit (e.g., > 1600 chars).
  - Disable submit button while `isSubmitting === true` with `"Searching rulebook..."` feedback.
- **Answer Card**:
  - Question heading + `<SourceBadge source={answer.source} isVerified={answer.is_verified} />` + `{renderAnswerAction?.(answer)}`.
  - When `answer.found_in_rules === false`: render an amber notice (`"This question was not explicitly covered in the indexed rulebook excerpts."`) above the answer.
  - Render `answer.answer_markdown` via `<MarkdownContent />` (XSS-safe, GFM tables enabled).
  - **Citations (`CitationCard.tsx`)**:
    - When `answer.citations.length > 0`: render `"Sources (${answer.citations.length})"` list of `<CitationCard />` items.
    - Each `CitationCard` displays `formatCitationLabel(page_number, section_title, index)` as a toggle button (`aria-expanded`) that expands to show the exact quoted `text` excerpt cleanly.

#### E. `GameWorkspacePage.tsx` Tab Bar Upgrade
- Accessible ARIA tabs (`role="tablist"`, `role="tab"`, `aria-selected`, `role="tabpanel"`):
  - `Rules` (default active tab)
  - `Quick Recap`
  - `Ask Q&A` (shows count badge when `qaEntries.length > 0`)
- State for `useQuickRecap` and `useRuleQa` lives in `GameWorkspaceContent` (which is keyed by `gameId`), guaranteeing:
  - Switching tabs preserves recap and Q&A history.
  - Switching games cleanly resets recap and Q&A history.

### 3. Planned Automated Unit & Component Tests

1. `src/api/gamesApi.test.ts`:
   - `should_post_game_title_and_default_top_k_when_generating_quick_recap`
   - `should_post_trimmed_question_and_game_title_when_asking_rule_question`
2. `src/features/games/citationHelpers.test.ts`:
   - `should_resolve_cited_chunk_ids_to_human_readable_page_and_section_labels`
   - `should_fallback_gracefully_when_cited_chunk_id_is_missing_from_sections`
3. `src/features/games/QuickRecapPanel.test.tsx`:
   - `should_generate_and_display_structured_quick_recap_with_grounded_badge_and_citations`
   - `should_show_ungrounded_warning_badge_when_recap_is_not_grounded`
   - `should_display_error_banner_with_retry_when_recap_request_fails`
   - `should_prevent_duplicate_requests_while_recap_is_loading`
4. `src/features/games/RuleQaPanel.test.tsx`:
   - `should_submit_question_display_markdown_answer_and_expand_citation_excerpts`
   - `should_display_not_found_in_rules_notice_when_found_in_rules_is_false`
   - `should_preserve_question_input_and_show_error_when_ask_request_fails`
   - `should_not_submit_when_question_is_blank_whitespace`
5. `src/features/games/GameWorkspacePage.test.tsx` (extended):
   - `should_preserve_recap_and_qa_state_when_switching_tabs_within_same_game`
   - `should_reset_recap_and_qa_state_when_navigating_to_different_game`

### 4. Verification Commands
```bash
cd frontend
npm run typecheck && npm run lint && npm run format:check && npm run test && npm run build
cd ..
uv run pytest && uv run ruff check .
```
