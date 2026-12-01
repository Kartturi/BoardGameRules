# Task 10d: Save Actions, Saved History & Admin PDF Upload

## Objective
Complete the end-to-end user retention and administrator workflows: wire reusable "Save" actions into the Rule Reader, Quick Recap, and RAG Q&A panels; build the personal **Saved History** page with filtering and safe Markdown viewing; and build the admin-only **PDF Manual Upload & Pending Queue** page covering the remaining Task 9 backend endpoints.

## Requirements
- Implement `frontend/src/api/historyApi.ts` (`listHistory`, `saveHistoryEntry`) and `frontend/src/api/adminApi.ts` (`uploadManualPdf`, `listPendingUploads`).
- Build a reusable `SaveEntryButton` component (`idle` -> `saving` -> `saved` / `error`) that disables itself once saved to prevent duplicate history entries.
- Wire `SaveEntryButton` into the extension slots prepared in Tasks 10b & 10c:
  - **Rule Reader** (`entry_type: "full_rules"`), assembling & safely truncating content to `<= 100,000` chars so verified PDFs (whose `summary_markdown` is empty) never trigger HTTP 422.
  - **Quick Recap** (`entry_type: "quick_recap"`), using `recap.is_grounded ? manual.source : "ai_generated"` so ungrounded recaps are never mislabeled as `manual_pdf`.
  - **RAG Q&A** (`entry_type: "qa_answer"`), truncating `prompt_or_heading` to `<= 500` chars so valid 501–2,000 char questions never trigger HTTP 422.
- Build `HistoryPage` (`/history`) listing the authenticated user's saved entries (`GET /api/v1/history`) with entry-type filter tabs (`All`, `Full Rules`, `Quick Recaps`, `Q&A Answers`), text search, and expandable safe Markdown viewer.
- Build `AdminUploadPage` (`/admin`, guarded by `ProtectedRoute requireAdmin`) with `PdfUploadForm` (`POST /api/v1/admin/manuals/upload`) and `PendingQueueTable` (`GET /api/v1/admin/manuals/pending`).

---

## Technical Implementation Plan (Ready for Step 5)

> **Prerequisite**: Task 10c (`feat/task-10c-quick-recap-and-rag-qa`) merged into `master`.
> **Branch**: `git checkout -b feat/task-10d-saved-history-and-admin-upload` (from `master`)
> **Design Status**: Approved after Devil's Advocate review. Proceed directly to Step 5 (Implement & Verify), then Steps 6–9 (Three-Stage PR Review & Merge).

### 1. Directory & File Layout (`frontend/src/`)

```text
frontend/src/
├── api/
│   ├── historyApi.ts                # listHistory, saveHistoryEntry
│   ├── adminApi.ts                  # uploadManualPdf (FormData), listPendingUploads
│   ├── historyApi.test.ts
│   └── adminApi.test.ts
├── components/
│   ├── SaveEntryButton.tsx          # Reusable Save button (idle / saving / saved / error retry)
│   └── SaveEntryButton.test.tsx
└── features/
    ├── games/
    │   ├── savePayloadHelpers.ts    # Pure payload builders: buildFullRulesSavePayload, buildRecapSavePayload, buildQaSavePayload
    │   ├── savePayloadHelpers.test.ts
    │   └── GameWorkspacePage.tsx    # Plug SaveEntryButton into RuleReaderPanel, QuickRecapPanel, RuleQaPanel slots
    ├── history/
    │   ├── historyHelpers.ts        # Pure filtering (by entry_type + search query) and date/type label helpers
    │   ├── HistoryPage.tsx          # Fetches GET /api/v1/history, filter bar, search input, empty/error states
    │   ├── HistoryEntryCard.tsx     # Collapsible entry card with entry_type pill, SourceBadge, safe MarkdownContent
    │   ├── historyHelpers.test.ts
    │   └── HistoryPage.test.tsx
    └── admin/
        ├── uploadValidation.ts      # Pure client-side validation (.pdf extension, non-empty, <= 50 MB, title/edition lengths)
        ├── AdminUploadPage.tsx      # Composed admin page combining PdfUploadForm + PendingQueueTable
        ├── PdfUploadForm.tsx        # File picker, game_title, optional edition, multipart submit, 413 handling
        ├── PendingQueueTable.tsx    # Queue table with status pills (pending/processing/completed/failed) & Refresh button
        ├── uploadValidation.test.ts
        └── AdminUploadPage.test.tsx
```

Update `frontend/src/App.tsx`:
- Route `/history` -> `<HistoryPage />`
- Route `/admin` -> `<ProtectedRoute requireAdmin><AdminUploadPage /></ProtectedRoute>`
- Delete `frontend/src/pages/PlaceholderPage.tsx` once no longer referenced!

### 2. Exact Module Contracts & Backend Contract Guards

#### A. `src/api/historyApi.ts`
- `listHistory(client, signal?: AbortSignal): Promise<UserHistoryListResponse>` -> `GET /api/v1/history`
- `saveHistoryEntry(client, body: SaveUserEntryBody): Promise<SavedUserEntryResponse>` -> `POST /api/v1/history` (returns HTTP 201)

#### B. `src/api/adminApi.ts` (Multipart Upload Gotchas)
- `uploadManualPdf(client, input: { file: File; gameTitle: string; edition?: string }): Promise<PendingPdfResponse>`:
  - Construct `const formData = new FormData();`
  - `formData.append("file", input.file);`
  - `formData.append("game_title", input.gameTitle.trim());`
  - **CRITICAL**: Only append `"edition"` when `input.edition?.trim()` is non-empty! (`routes/admin.py:83` defaults missing `"edition"` to `"standard"`, whereas an empty string `""` fails backend validation with HTTP 400).
  - Pass `formData` to `client.request("/api/v1/admin/manuals/upload", { method: "POST", body: formData })` so `client.ts` omits `Content-Type` and lets the browser set the multipart boundary.
- `listPendingUploads(client, signal?: AbortSignal): Promise<PendingPdfListResponse>` -> `GET /api/v1/admin/manuals/pending`

#### C. `src/features/games/savePayloadHelpers.ts` (Pure Functions Preventing All 422/Mislabelling Bugs)
Constants mirroring `src/boardgamerules/api/schemas.py`:
- `MAX_HEADING_LENGTH = 500`
- `MAX_CONTENT_MARKDOWN_LENGTH = 100_000`
- `TRUNCATION_NOTICE = "\n\n---\n*[Content truncated to fit the 100,000-character saved entry limit.]*"`

1. `truncateHeading(text: string, maxLength = MAX_HEADING_LENGTH): string`
   - Trims `text`. If `<= maxLength`, returns it unchanged. Otherwise returns `${trimmed.slice(0, maxLength - 3).trimEnd()}...`.
2. `buildFullRulesMarkdown(manual: GameManualResponse, sections: readonly RuleSectionResponse[]): string | null`
   - If `manual.summary_markdown.trim().length > 0`, start from `manual.summary_markdown.trim()`.
   - Otherwise, if `sections.length > 0`, assemble sections formatted as:
     `## ${sectionTitle ?? "Section"} (Page ${pageNumber})\n\n${text}` separated by `\n\n`.
   - Otherwise return `null` (disables Save button cleanly instead of sending empty string -> HTTP 422!).
   - If result exceeds `MAX_CONTENT_MARKDOWN_LENGTH`, slice safely and append `TRUNCATION_NOTICE` so total length is strictly `<= 100_000`.
3. `buildFullRulesSavePayload(manual: GameManualResponse, sections: readonly RuleSectionResponse[]): SaveUserEntryBody | null`
   - Returns `null` if `buildFullRulesMarkdown` returns `null`.
   - `entry_type: "full_rules"`, `prompt_or_heading: truncateHeading(`${manual.game_title} — Full Rules (${manual.edition})`)`, `source: manual.source`.
4. `buildRecapSavePayload(manual: GameManualResponse, recap: QuickRecapResponse): SaveUserEntryBody`
   - `entry_type: "quick_recap"`, `prompt_or_heading: truncateHeading(`${manual.game_title} — Quick Recap`)`, `content_markdown: truncateMarkdown(recap.markdown)`.
   - **CRITICAL**: `source: recap.is_grounded ? manual.source : "ai_generated"` (never mislabels an ungrounded AI recap as `"manual_pdf"`!).
5. `buildQaSavePayload(gameTitle: string, answer: RuleAnswerResponse): SaveUserEntryBody`
   - `entry_type: "qa_answer"`, `prompt_or_heading: truncateHeading(answer.question)` (prevents 422 on 501–2,000 char questions!), `content_markdown: truncateMarkdown(answer.answer_markdown)`, `source: answer.source`.

#### D. `src/components/SaveEntryButton.tsx`
- Props:
  ```ts
  export interface SaveEntryButtonProps {
    readonly payload: SaveUserEntryBody | null;
    readonly onSave: (body: SaveUserEntryBody) => Promise<SavedUserEntryResponse>;
    readonly label?: string; // Default: "Save to History"
  }
  ```
- Local state: `"idle" | "saving" | "saved" | "error"` + `errorMessage`.
- Disabled when `payload === null`, `status === "saving"`, or `status === "saved"`.
- Once `"saved"`, displays a crisp `"Saved"` checkmark state so repeated clicks cannot create duplicate database entries (since `POST /api/v1/history` creates a new UUID every call).
- On `"error"`, shows inline error text and allows clicking `"Retry Save"`.

#### E. `src/features/history/HistoryPage.tsx` & `HistoryEntryCard.tsx`
- Loads `GET /api/v1/history` on mount (with `AbortController` cleanup and Retry on error).
- Filter controls:
  - Entry-type filter chips: `All`, `Full Rules` (`full_rules`), `Quick Recaps` (`quick_recap`), `Q&A Answers` (`qa_answer`) with counts.
  - Search input filtering by `game_title`, `prompt_or_heading`, or `content_markdown` (case-insensitive).
- `HistoryEntryCard`:
  - Shows `game_title`, `prompt_or_heading`, entry-type badge, `<SourceBadge source={entry.source} isVerified={entry.source !== "ai_generated"} />`, formatted `created_at` date, and Expand/Collapse toggle (`aria-expanded`) rendering `entry.content_markdown` via `<MarkdownContent />`.
- Empty state: helpful prompt + link to `/games` (`"Browse Games"`).

#### F. `src/features/admin/AdminUploadPage.tsx`, `PdfUploadForm.tsx` & `PendingQueueTable.tsx`
- Pure validation (`uploadValidation.ts`):
  - `MAX_UPLOAD_PDF_BYTES = 50 * 1024 * 1024` (matches `ApiSettings.max_upload_pdf_bytes` default).
  - `validatePdfUploadInput({ file, gameTitle, edition })`:
    - `file` required, `file.size > 0`, `file.size <= MAX_UPLOAD_PDF_BYTES`, and `file.name.toLowerCase().endsWith(".pdf")` (do **not** reject empty `file.type === ""`, which is common on Linux/Windows browsers!).
    - `gameTitle.trim()`: 1..200 chars.
    - `edition.trim()`: 0..100 chars (optional; blank means omit so backend defaults to `"standard"`).
- `PdfUploadForm`:
  - Inputs: PDF file input (`accept=".pdf,application/pdf"`), `Game Title` (required, max 200), `Edition` (optional, placeholder `"standard"`, max 100).
  - Submits via `uploadManualPdf()`.
  - On HTTP `413` (`PayloadTooLargeError`): shows friendly `"PDF exceeds the maximum allowed upload size."` message.
  - On HTTP `202 Accepted`: resets form, displays success confirmation banner with `pending_id` & `file_key`, and immediately refreshes `PendingQueueTable` (or prepends the returned `PendingPdfResponse` and triggers a background refresh).
- `PendingQueueTable`:
  - Loads `GET /api/v1/admin/manuals/pending` on mount with a manual `"Refresh Queue"` button.
  - Displays `game_title`, `edition`, status pill (`pending`, `processing`, `completed`, `failed`), `created_at`, `processed_at`, and `error_message` (if `failed`).

### 3. Planned Automated Unit & Component Tests

1. `src/api/historyApi.test.ts`:
   - `should_list_user_history_entries_from_history_endpoint`
   - `should_post_save_user_entry_body_to_history_endpoint`
2. `src/api/adminApi.test.ts`:
   - `should_send_multipart_form_data_and_omit_blank_edition_when_uploading_pdf`
   - `should_include_trimmed_edition_when_provided_in_pdf_upload`
   - `should_list_pending_manual_uploads_from_admin_endpoint`
3. `src/features/games/savePayloadHelpers.test.ts`:
   - `should_use_summary_markdown_when_non_empty_for_full_rules_save`
   - `should_assemble_and_truncate_sections_within_100k_chars_when_summary_is_empty`
   - `should_return_null_full_rules_payload_when_manual_has_no_summary_or_sections`
   - `should_label_ungrounded_quick_recap_as_ai_generated_source`
   - `should_truncate_qa_heading_to_500_chars_when_question_exceeds_limit`
4. `src/components/SaveEntryButton.test.tsx`:
   - `should_transition_from_idle_to_saving_to_disabled_saved_state_on_success`
   - `should_show_error_and_allow_retry_when_save_fails`
   - `should_render_disabled_when_payload_is_null`
5. `src/features/history/historyHelpers.test.ts` & `HistoryPage.test.tsx`:
   - `should_filter_saved_entries_by_entry_type_and_search_query`
   - `should_expand_saved_entry_and_render_safe_markdown_content`
   - `should_render_empty_state_with_link_to_games_when_history_is_empty`
6. `src/features/admin/uploadValidation.test.ts` & `AdminUploadPage.test.tsx`:
   - `should_accept_pdf_with_empty_mime_type_when_filename_ends_with_pdf`
   - `should_reject_non_pdf_oversized_file_or_blank_game_title`
   - `should_upload_pdf_and_refresh_pending_queue_table_on_success`
   - `should_display_pending_queue_statuses_and_failed_error_messages`
   - `should_block_non_admin_user_from_accessing_admin_route`

### 4. Verification Commands
```bash
cd frontend
npm run typecheck && npm run lint && npm run format:check && npm run test && npm run build
cd ..
uv run pytest && uv run ruff check . && uv run python scripts/collect_concepts.py --check
```

### 5. Parent Task Completion Note
Once Task 10d is approved and merged, move `tasks/task_010d_saved_history_and_admin_upload.md` AND the parent index `tasks/task_010_react_typescript_frontend.md` into `tasks/done/` and update `tasks/README.md`.
