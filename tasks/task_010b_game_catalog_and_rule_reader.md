# Task 10b: Game Catalog, Rule Resolver & Rulebook Reader

## Objective
Build the core game browsing, 3-tier rulebook resolution, and rule reading experience: a searchable paginated game catalog, a "Resolve / Find Any Game" form that triggers the backend's 3-tier pipeline (`Indexed RAG` -> `Internet Fetch` -> `AI Fallback`), and a safe, readable Rulebook Reader workspace with source/verification badges and indexed rule sections.

## Requirements
- Implement `frontend/src/api/gamesApi.ts` covering `listGames`, `getGameManual`, `getGameSections`, and `resolveGameRules`.
- Build reusable UI primitives: `SourceBadge` (Official PDF / Web Rulebook / AI-Generated + Verified/Unverified indicator) and `MarkdownContent` (XSS-safe `react-markdown` + `remark-gfm` for tables, strict `http:`/`https:` links, no raw HTML, no untrusted remote images).
- Build `GamesPage` (`/games`) with debounced catalog search (`GET /api/v1/games?query=...`), pagination ("Load more" with offset reset on query change), and a "Find / Resolve New Game" form (`POST /api/v1/games/resolve`).
- Build `GameWorkspacePage` (`/games/:gameId`) handling both persisted manuals (`GET /api/v1/games/{game_id}` + `/sections`) and ephemeral non-persisted AI fallback manuals passed via router navigation state (preventing 404 crashes!).
- Build `RuleReaderPanel` with safe summary markdown, validated external source link, searchable/filterable rulebook sections with client-side slicing (for 200+ chunk PDFs), and an optional `headerAction` slot so Task 10d can plug in `SaveEntryButton` cleanly without rewriting this view.

---

## Technical Implementation Plan (Ready for Step 5)

> **Prerequisite**: Task 10a (`feat/task-10a-frontend-foundation-and-auth`) merged into `master`.
> **Branch**: `git checkout -b feat/task-10b-game-catalog-and-rule-reader` (from `master`)
> **Design Status**: Approved after Devil's Advocate review. Proceed directly to Step 5 (Implement & Verify), then Steps 6–9 (Three-Stage PR Review & Merge).

### 1. New Dependencies (`frontend/package.json`)
- `react-markdown`
- `remark-gfm` (required so board game scoring/setup tables render properly instead of raw `|` text)

Update `frontend/package-lock.json` cleanly via `npm install`.

### 2. Directory & File Layout (`frontend/src/`)

```text
frontend/src/
├── api/
│   ├── gamesApi.ts                  # listGames, getGameManual, getGameSections, resolveGameRules
│   └── gamesApi.test.ts
├── components/
│   ├── MarkdownContent.tsx          # Safe react-markdown + remark-gfm renderer (no rehype-raw, safe links, no remote img)
│   ├── SourceBadge.tsx              # Clear visual badge for manual_pdf / internet_api / ai_generated + is_verified
│   ├── MarkdownContent.test.tsx
│   └── SourceBadge.test.tsx
└── features/
    └── games/
        ├── gameHelpers.ts           # Pure helpers: safe HTTP URL check, section filtering, pagination math, source labels
        ├── useGameCatalog.ts        # Debounced search, AbortController, offset reset, loadMore
        ├── useGameWorkspace.ts      # Loads manual + conditional /sections; handles ephemeral AI fallback state
        ├── GamesPage.tsx            # Composed catalog page: ResolveGameForm + search input + GameCatalogList
        ├── ResolveGameForm.tsx      # 3-tier rule resolution form (max 200 chars, pending progress state)
        ├── GameCatalogList.tsx      # Responsive cards with SourceBadge, edition, and "Open Rules" link
        ├── GameWorkspacePage.tsx    # Outer route wrapper keying inner workspace by gameId to prevent cross-game leakage
        ├── RuleReaderPanel.tsx      # Manual header, optional headerAction slot, summary markdown, searchable sliced sections
        ├── gameHelpers.test.ts
        ├── GamesPage.test.tsx
        └── GameWorkspacePage.test.tsx
```

Update `frontend/src/App.tsx`:
- Route `/games` -> `<GamesPage />`
- Route `/games/:gameId` -> `<GameWorkspacePage />`
- Index route `/` -> `<Navigate to="/games" replace />`

### 3. Exact Module Contracts, Edge Cases & Security Invariants

#### A. `src/api/gamesApi.ts`
- `listGames(client, params: { query?: string; limit?: number; offset?: number; signal?: AbortSignal }): Promise<GameListResponse>`
  - Builds `URLSearchParams`; only sets `query` if `query.trim()` is non-empty (capped/sliced to 200 chars to match `Query(max_length=200)`).
  - Calls `GET /api/v1/games?...`.
- `getGameManual(client, gameId: string, signal?: AbortSignal): Promise<GameManualResponse>`
  - Calls `GET /api/v1/games/${encodeURIComponent(gameId)}`.
- `getGameSections(client, gameId: string, signal?: AbortSignal): Promise<GameSectionsResponse>`
  - Calls `GET /api/v1/games/${encodeURIComponent(gameId)}/sections`.
- `resolveGameRules(client, gameTitle: string, signal?: AbortSignal): Promise<ResolvedRulesResponse>`
  - Calls `POST /api/v1/games/resolve` with `{ game_title: gameTitle.trim() }`.

#### B. `src/components/MarkdownContent.tsx` (XSS Hardening)
- Uses `<ReactMarkdown remarkPlugins={[remarkGfm]} ...>` with **zero** `rehype-raw` and **zero** `dangerouslySetInnerHTML`.
- Custom `urlTransform` / component overrides:
  - `a`: only render clickable `<a href={safeHref} target="_blank" rel="noopener noreferrer">` if `isSafeHttpUrl(href)` is `true` (`http:` or `https:` via `new URL(href)`). Otherwise render plain `<span>{children}</span>` (blocks `javascript:`, `data:`, `vbscript:`).
  - `img`: render safe fallback text (e.g., `<span>{alt || "[Image omitted]"}</span>`) instead of `<img src>` to prevent untrusted external tracking pixels or remote image loads from AI/PDF markdown.
- Apply clean, readable typography styles (headings, lists, blockquotes, code blocks, tables with borders/horizontal scroll).

#### C. `src/components/SourceBadge.tsx`
- Props: `{ readonly source: ManualSource; readonly isVerified: boolean; readonly fromCache?: boolean }`.
- Plain-English labels & clear visual contrast:
  - `manual_pdf` -> `"Official PDF"` (green / verified styling)
  - `internet_api` -> `"Web Rulebook"` (blue / verified styling)
  - `ai_generated` -> `"AI-Generated · Unverified"` (amber warning styling so players know it is an AI fallback!)
- When `!isVerified && source !== "ai_generated"`, also display `"Unverified"`.
- Optional `"Cached"` pill when `fromCache === true`.

#### D. `src/features/games/GamesPage.tsx` & `useGameCatalog.ts`
- **Search & Debounce**:
  - Debounce `query` changes by ~250ms and abort any in-flight `listGames` request via `AbortController` so fast typing never renders stale results.
  - Enforce `maxLength={200}` on the search input.
  - Whenever `query` changes: reset `offset = 0` and **replace** the list (never append onto previous query results!).
  - Pagination: `limit = 24`; show `"Load more"` button whenever `games.length < total`, appending the next page (`offset = games.length`).
- **Resolve New Game (`ResolveGameForm.tsx`)**:
  - Single-field form (`game_title`, required, trimmed, max 200 chars).
  - While `POST /api/v1/games/resolve` is pending (can take 15–45 seconds on Tier 2 / Tier 3): disable submit button, show clear progress status (`"Searching rulebooks and preparing rules..."`).
  - On success (`ResolvedRulesResponse`): navigate to `/games/${encodeURIComponent(resolved.manual.game_id)}` passing router navigation state:
    ```ts
    export interface GameRouteState {
      readonly resolvedManual?: GameManualResponse;
      readonly fromCache?: boolean;
    }
    ```
  - On error (e.g. `502` when Gemini / internet fetcher is unconfigured in `dev_local`): show clear `<ErrorBanner />` without clearing the user's typed title.

#### E. `src/features/games/GameWorkspacePage.tsx` & `useGameWorkspace.ts`
- **Prevent Cross-Game State Leakage**:
  - Outer `GameWorkspacePage` reads `gameId` from `useParams()` and renders `<GameWorkspaceContent key={gameId} gameId={gameId} initialState={routeState} />`. Changing routes from `/games/catan` to `/games/wingspan` automatically resets all local state!
- **Prevent 404 on Ephemeral AI Fallback Manuals (CRITICAL)**:
  - In `orchestrator/service.py`, when Tier-2 fails (`ExternalRuleFetchError` / `RagIngestionError`), `resolve_rules()` returns an AI fallback manual with `persist=False` (not saved in `manual_repo`).
  - Therefore, inside `useGameWorkspace(gameId, initialState)`:
    1. If `initialState?.resolvedManual` matches `gameId` (and `manual.source === "ai_generated"` or `!manual.is_verified`), use `initialState.resolvedManual` directly without immediately failing if `GET /api/v1/games/{gameId}` returns `404`! Mark `isEphemeralFallback = true` when a background check or `manual.source === "ai_generated" && !fromCache` indicates it may not be persisted — even simpler and cleaner:
       - If `initialState?.resolvedManual` is present and `initialState.resolvedManual.game_id === gameId`: render it immediately!
       - Only call `getGameSections(client, gameId)` when `manual.is_verified === true` (AI fallback manuals have zero Qdrant chunks).
       - If `initialState?.resolvedManual` is NOT present (e.g., direct URL visit or page refresh): call `getGameManual(client, gameId)` first; if `manual.is_verified === true`, also call `getGameSections(client, gameId)`.
       - If `getGameManual` returns `404`: render a helpful `"Rulebook not found in library"` state with a button to go back to `/games` and resolve it.
    2. If `initialState?.resolvedManual` is an unverified AI fallback (`!manual.is_verified && !initialState.fromCache`), show a subtle info banner: `"AI-generated fallback preview — save it to your History if you want to keep it after refreshing."`
- **No Dead Placeholder Tabs**:
  - Keep `GameWorkspaceContent` as a clean single Rule Reader view in Task 10b (with a back link `"← Back to Games"`). Task 10c will introduce the 3-tab bar (`Rules` | `Quick Recap` | `Ask Q&A`) when those features actually exist.

#### F. `src/features/games/RuleReaderPanel.tsx`
- Props:
  ```ts
  export interface RuleReaderPanelProps {
    readonly manual: GameManualResponse;
    readonly sections: readonly RuleSectionResponse[];
    readonly sectionsLoading: boolean;
    readonly sectionsError: string | null;
    readonly fromCache?: boolean;
    readonly headerAction?: ReactNode; // Clean extension slot for Task 10d's SaveEntryButton!
  }
  ```
- Renders:
  1. Header: `manual.game_title`, `edition`, `<SourceBadge />`, optional validated external link (only render `<a href={manual.source_url_or_path}>` if `isSafeHttpUrl(manual.source_url_or_path)` — for `manual_pdf` this is a storage key like `incoming/catan.pdf`, so render it as plain metadata text or omit as link!), and `{headerAction}`.
  2. Overview / Summary section when `manual.summary_markdown.trim().length > 0` rendered with `<MarkdownContent />`.
  3. Indexed Rulebook Sections (when `sections.length > 0`):
     - Local section filter input (`"Filter rulebook sections..."`, matches `section_title`, `text`, or `page_number`).
     - **Client-side slicing** (`VISIBLE_SECTIONS_STEP = 25`): render the first `visibleCount` matching sections with a `"Show more sections (X remaining)"` button so 300-chunk PDFs stay snappy. Reset `visibleCount = 25` whenever the filter text changes.
     - Each section card shows `Page {page_number}` (when non-null), `section_title` (when non-null), and `<MarkdownContent content={section.text} />`.
  4. Empty fallback message if both `summary_markdown` and `sections` are empty.

### 4. Planned Automated Unit & Component Tests

1. `src/api/gamesApi.test.ts`:
   - `should_encode_query_and_pagination_params_when_listing_games`
   - `should_url_encode_game_id_when_fetching_manual_and_sections`
   - `should_post_trimmed_game_title_when_resolving_rules`
2. `src/components/MarkdownContent.test.tsx`:
   - `should_render_gfm_tables_and_safe_https_links_with_noopener_noreferrer`
   - `should_strip_raw_html_and_block_javascript_urls_and_remote_images`
3. `src/components/SourceBadge.test.tsx`:
   - `should_render_official_pdf_web_rulebook_and_ai_unverified_badges`
4. `src/features/games/gameHelpers.test.ts`:
   - `should_validate_only_http_and_https_urls_as_safe`
   - `should_filter_sections_by_title_text_or_page_number`
5. `src/features/games/GamesPage.test.tsx`:
   - `should_list_cached_games_and_load_more_pages_when_clicking_load_more`
   - `should_reset_offset_and_replace_list_when_search_query_changes`
   - `should_resolve_game_and_navigate_with_resolved_manual_state`
   - `should_show_error_banner_when_resolve_request_fails`
6. `src/features/games/GameWorkspacePage.test.tsx`:
   - `should_load_manual_and_sections_for_verified_game`
   - `should_render_ephemeral_ai_fallback_from_route_state_without_calling_sections_or_404ing`
   - `should_render_not_found_state_when_direct_visit_returns_404`
   - `should_slice_large_section_lists_and_expand_when_clicking_show_more`
   - `should_not_render_storage_file_key_as_clickable_link`

### 5. Verification Commands
```bash
cd frontend
npm run typecheck && npm run lint && npm run format:check && npm run test && npm run build
cd ..
uv run pytest && uv run ruff check .
```
