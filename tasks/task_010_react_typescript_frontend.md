# Task 10: React & TypeScript Frontend UI (Parent Epic)

## Objective
Build a clean, intuitive React + TypeScript web interface (`frontend/`) for signing in, browsing and resolving board game rules, generating Quick Recaps, asking grounded RAG rule questions, saving entries to personal history, and uploading official PDFs (admin).

## Subtask Breakdown
To keep each PR focused, digestible, and independently verifiable, Task 10 is split into 4 sequential subtasks (each with its own detailed Technical Implementation Plan):

1. **[Task 10a: Frontend Foundation, Typed API Client & Auth Shell](done/task_010a_frontend_foundation_and_auth.md)** *(Done)*
   - Vite + React + TypeScript (strict) + Tailwind CSS v4 + React Router v7 (library mode) + ESLint/Prettier + Vitest/RTL.
   - Typed `ApiClient` mirroring `src/boardgamerules/api/schemas.py`, dual-mode auth (`dev_local` & `@react-oauth/google` with `sessionStorage`), protected App Shell, and frontend CI job.
2. **[Task 10b: Game Catalog, Rule Resolver & Rulebook Reader](done/task_010b_game_catalog_and_rule_reader.md)** *(Done)*
   - Searchable/paginated game catalog, 3-tier "Resolve Any Game" flow (including safe handling of non-persisted AI fallback manuals), XSS-safe Markdown + GFM table rendering, source/verified badges, and client-sliced rulebook sections.
3. **[Task 10c: Quick Recap Generator & Interactive RAG Q&A with Citations](done/task_010c_quick_recap_and_rag_qa.md)** *(Done)*
   - 3-tab Game Workspace (`Rules` | `Quick Recap` | `Ask Q&A`), structured Quick Recap with resolved page/section citations, and interactive RAG Q&A thread with expandable `CitationCard` excerpts.
4. **[Task 10d: Save Actions, Saved History & Admin PDF Upload](task_010d_saved_history_and_admin_upload.md)**
   - Reusable `SaveEntryButton` across Rules, Recaps, and Q&A answers (with backend 422 & grounding guards), filterable **Saved History** page, and admin-only **PDF Upload & Pending Queue** page.

## Completion Rule
Complete and merge subtasks `10a` → `10b` → `10c` → `10d` sequentially. When `10d` is finalized, move both `task_010d_saved_history_and_admin_upload.md` and this parent file into `tasks/done/`.
