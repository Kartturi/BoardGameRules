# Task 10a: Frontend Foundation, Typed API Client & Auth Shell

## Objective
Bootstrap the `frontend/` React + TypeScript application (Vite, Tailwind CSS v4, React Router v7 library mode, ESLint, Prettier, Vitest + React Testing Library), build the typed HTTP API client mirroring the FastAPI backend DTOs, implement dual-mode authentication (`dev_local` and Google OAuth via `@react-oauth/google` with `sessionStorage` JWT persistence), provide the protected App Shell, and wire frontend quality checks into GitHub Actions CI.

## Requirements
- Scaffold `frontend/` with Vite + React + TypeScript (strict mode), Tailwind CSS v4, ESLint, Prettier, and Vitest + React Testing Library.
- Mirror all Task 9 backend DTOs from `src/boardgamerules/api/schemas.py` as `readonly` TypeScript types in `frontend/src/api/types.ts`.
- Implement a typed HTTP client (`frontend/src/api/client.ts`) with Bearer token injection, `FormData` support, `AbortSignal` support, FastAPI error normalization (both string `detail` and 422 validation error arrays), and safe 401 session-expiry handling.
- Implement `AuthContext` (`sessionStorage` token persistence, boot-time `/api/v1/auth/config` discovery and `/api/v1/auth/me` session verification, `googleLogout()` on sign-out) and dual-mode `LoginPage` (`dev_local` form or Google Sign-In button).
- Implement `ProtectedRoute` (with safe internal redirect validation) and `AppLayout` navigation shell (`Games`, `Saved History`, and admin-only `Admin Upload` link when `user.is_admin === true`), with clean placeholder pages for routes implemented in Tasks 10b–10d.
- Add a `frontend-quality-and-tests` job to `.github/workflows/ci.yml` running `npm ci`, typecheck, lint, format check, tests, and production build.

---

## Technical Implementation Plan (Ready for Step 5)

> **Branch**: `git checkout -b feat/task-10a-frontend-foundation-and-auth` (from `master`)
> **Design Status**: Approved after Devil's Advocate review. Proceed directly to Step 5 (Implement & Verify), then Steps 6–9 (Three-Stage PR Review & Merge).

### 1. Project Scaffold & Tooling (`frontend/`)

Initialize `frontend/` with Node 24 / npm and commit `frontend/package-lock.json` (required for deterministic `npm ci` in CI).

**Dependencies (`dependencies`)**:
- `react`, `react-dom` (React 19; verify `@react-oauth/google` peer dependency installs cleanly with zero `--legacy-peer-deps` workarounds — if `@react-oauth/google` conflicts with React 19 in npm, pin React 18.3.x cleanly rather than using `--legacy-peer-deps`).
- `react-router-dom` (v7 in **Library / Declarative mode**: `BrowserRouter`, `Routes`, `Route`, `Navigate` — do **not** use Framework/SSR mode).
- `@react-oauth/google`

**Dev Dependencies (`devDependencies`)**:
- `vite`, `@vitejs/plugin-react`
- `typescript`, `@types/react`, `@types/react-dom`
- `tailwindcss`, `@tailwindcss/vite` (Tailwind CSS v4)
- `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`
- `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, `prettier`

**`frontend/package.json` scripts**:
```json
{
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "format": "prettier --write src",
    "format:check": "prettier --check src",
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

**`frontend/tsconfig.app.json` compiler strictness**:
- `"strict": true`
- `"noUncheckedIndexedAccess": true`
- `"noUnusedLocals": true`
- `"noUnusedParameters": true`
- `"noFallthroughCasesInSwitch": true`
- Zero `any` in production or test code.

**`frontend/vite.config.ts`**:
- Plugins: `react()`, `tailwindcss()`.
- Dev server on port `5173` (matches `ApiSettings.cors_origins` in `src/boardgamerules/api/config.py`).
- Proxy `/api` and `/health` to `http://localhost:8080` (`changeOrigin: true`) so local development works out of the box with zero CORS friction, while also supporting `VITE_API_BASE_URL` for direct cross-origin deployments:
  ```ts
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:8080", changeOrigin: true },
      "/health": { target: "http://localhost:8080", changeOrigin: true },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: false,
    css: false,
  }
  ```
- Create `frontend/.env.example` documenting `VITE_API_BASE_URL=` (leave empty to use Vite dev proxy / Nginx `/api` proxy, or set e.g. `http://localhost:8080`).

### 2. Directory & File Layout (`frontend/src/`)

Follow the **Composed Method Pattern** and **Three-Tier Stepdown Rule** (`AGENTS.md` §1.2 & §1.9): exported public entry point/component/client at the top of each file, collaborating hooks/sub-components in the middle, private pure helper functions at the bottom. Add `// CONCEPT: [Category] Title` comments in plain English at key architectural boundaries.

```text
frontend/
├── .env.example
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.app.json
├── tsconfig.node.json
├── eslint.config.js
├── .prettierrc
├── vite.config.ts
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── index.css
    ├── api/
    │   ├── types.ts              # All readonly DTO interfaces & union types matching schemas.py
    │   ├── client.ts             # ApiClient, ApiError, FastAPI error normalizer, Bearer & FormData handling
    │   ├── authApi.ts            # getAuthConfig, loginWithGoogle, loginDevLocal, getCurrentProfile
    │   └── client.test.ts
    ├── auth/
    │   ├── tokenStorage.ts       # Pure sessionStorage wrapper (read/write/clear) + safe redirect validator
    │   ├── AuthContext.tsx       # AuthProvider + useAuth() hook
    │   ├── LoginPage.tsx         # Dual-mode login UI (dev_local form or Google OAuth button)
    │   ├── ProtectedRoute.tsx    # Auth gate + optional requireAdmin guard
    │   ├── tokenStorage.test.ts
    │   ├── AuthContext.test.tsx
    │   └── LoginPage.test.tsx
    ├── components/
    │   ├── AppLayout.tsx         # Sticky header, nav links, user badge, Sign Out button, <Outlet />
    │   ├── ErrorBanner.tsx       # Accessible role="alert" error display with optional retry action
    │   ├── LoadingSpinner.tsx    # Accessible role="status" loading indicator
    │   └── AppLayout.test.tsx
    ├── pages/
    │   └── PlaceholderPage.tsx   # Minimal temporary view for /games, /history, /admin until 10b-10d
    └── test/
        └── setup.ts              # Imports @testing-library/jest-dom/vitest + cleanup
```

### 3. Exact Module Contracts & Invariants

#### A. `src/api/types.ts` (1:1 Match with `src/boardgamerules/api/schemas.py`)
Define all properties as `readonly` and arrays as `readonly T[]`:
- Union string types matching `src/boardgamerules/domain/enums.py` & `api/config.py`:
  - `export type AuthMode = "dev_local" | "google";`
  - `export type ManualSource = "manual_pdf" | "internet_api" | "ai_generated";`
  - `export type ManualStatus = "ready" | "superseded";`
  - `export type PendingPdfStatus = "pending" | "processing" | "completed" | "failed";`
  - `export type SavedEntryType = "full_rules" | "quick_recap" | "qa_answer";`
- Request DTOs:
  - `GoogleLoginRequest { readonly id_token: string }`
  - `DevLoginRequest { readonly email?: string; readonly display_name?: string }`
  - `ResolveRulesRequest { readonly game_title: string }`
  - `QuickRecapRequest { readonly game_title: string; readonly top_k?: number }`
  - `AskQuestionRequest { readonly game_title: string; readonly question: string; readonly top_k?: number }`
  - `SaveUserEntryBody { readonly game_title: string; readonly entry_type: SavedEntryType; readonly prompt_or_heading: string; readonly content_markdown: string; readonly source: ManualSource }`
- Response DTOs:
  - `HealthResponse`, `AuthConfigResponse`, `UserProfileResponse`, `AuthSessionResponse`
  - `GameSummaryResponse`, `GameListResponse`, `GameManualResponse`, `ResolvedRulesResponse`
  - `RuleSectionResponse`, `GameSectionsResponse`, `QuickRecapResponse`
  - `RuleCitationResponse`, `RuleAnswerResponse`
  - `SavedUserEntryResponse`, `UserHistoryListResponse`
  - `PendingPdfResponse`, `PendingPdfListResponse`

#### B. `src/api/client.ts`
- `export class ApiError extends Error` with `readonly status: number`, `readonly detail: string`, `readonly isUnauthorized: boolean` (`status === 401`).
- `export interface ApiClientConfig`:
  - `readonly baseUrl: string` (default: normalize `import.meta.env.VITE_API_BASE_URL ?? ""` by stripping trailing `/`)
  - `readonly getToken: () => string | null`
  - `readonly onUnauthorized?: () => void`
  - `readonly fetchImpl?: typeof fetch` (dependency injection for isolated unit tests)
- `export interface RequestOptions`:
  - `readonly method?: "GET" | "POST"`
  - `readonly body?: unknown`
  - `readonly signal?: AbortSignal`
  - `readonly skipAuth?: boolean` (set `true` for `/api/v1/auth/config`, `/api/v1/auth/google`, `/api/v1/auth/dev-login`)
  - `readonly notifyOnUnauthorized?: boolean` (default `true` when `!skipAuth`, `false` when `skipAuth` — **CRITICAL**: prevents login endpoint 401 errors from wiping out LoginPage error messages!)
- **Headers & `FormData` invariant**:
  - Only attach `Authorization: Bearer ${token}` when `!options.skipAuth` and `token` is non-null.
  - When `body instanceof FormData`: pass `body` directly and **do NOT set `Content-Type`** (the browser must set `multipart/form-data; boundary=...`).
  - Otherwise when `body !== undefined`: set `Content-Type: application/json` and `JSON.stringify(body)`.
- **FastAPI error parsing (`extractErrorDetail`)**:
  - Try parsing response body as JSON:
    - If `typeof payload.detail === "string"` -> return `payload.detail`.
    - If `Array.isArray(payload.detail)` (FastAPI Pydantic 422 validation errors `[{ loc, msg, type }]`) -> join human-readable messages (e.g. `loc.slice(1).join(".") + ": " + msg` or `msg`).
  - If response is non-JSON (e.g., proxy HTML 502/504) -> return a clean fallback string (`Request failed with status ${status}`).
  - Re-throw `DOMException` `AbortError` untouched so callers can distinguish intentional cancellation from network errors.
- **Zero-PII discipline**: Never log JWT tokens, emails, or request bodies to `console`.

#### C. `src/api/authApi.ts`
Factory or pure functions taking `ApiClient`:
- `fetchAuthConfig(client, signal?)`: `GET /api/v1/auth/config` (`skipAuth: true`)
- `loginWithGoogle(client, idToken)`: `POST /api/v1/auth/google` (`skipAuth: true`)
- `loginDevLocal(client, payload?)`: `POST /api/v1/auth/dev-login` (`skipAuth: true`)
- `fetchCurrentProfile(client, signal?)`: `GET /api/v1/auth/me` (`notifyOnUnauthorized: false` during initial boot restoration so a stale token silently resets to login instead of looping)

#### D. `src/auth/tokenStorage.ts`
- `SESSION_TOKEN_KEY = "bgr_session_token"`.
- `readSessionToken(): string | null`, `writeSessionToken(token: string): void`, `clearSessionToken(): void` backed by `window.sessionStorage` (wrapped in safe `try/catch` in case storage is blocked).
- `resolveSafeRedirectPath(candidate: unknown, fallback = "/games"): string`:
  - Only accepts strings starting with `"/"` and NOT starting with `"//"` and NOT equal to `"/login"`. Prevents open redirects via `location.state.from`.

#### E. `src/auth/AuthContext.tsx`
- State machine (`status`):
  - `"booting"` — loading `/api/v1/auth/config` and validating any existing `sessionStorage` token via `/api/v1/auth/me`.
  - `"boot_error"` — `/api/v1/auth/config` failed (backend unreachable); renders clear error screen with a **Retry** button (never an infinite spinner!).
  - `"unauthenticated"` — config loaded, no valid session; optionally carries `sessionNotice` (e.g., `"Your session expired. Please sign in again."` when triggered by a 401 on an authenticated API call).
  - `"authenticated"` — `user: UserProfileResponse`, `token: string`, `authConfig: AuthConfigResponse`.
- Exposes via `useAuth()`:
  - `status`, `authConfig`, `user`, `apiClient`, `sessionNotice`, `bootError`
  - `retryBootstrap()`
  - `signInWithGoogle(idToken: string): Promise<void>`
  - `signInDevLocal(email: string, displayName: string): Promise<void>`
  - `signOut(): void` (clears `sessionStorage`, calls `googleLogout()` when `authConfig?.auth_mode === "google"`, resets user to `null`)
- Provide a single memoized `apiClient` instance wired to `readSessionToken` and `handleSessionExpired` (which clears token, sets `sessionNotice`, and moves status to `"unauthenticated"`).

#### F. `src/auth/LoginPage.tsx`
- If already `"authenticated"`, redirect to `resolveSafeRedirectPath(location.state?.from)`.
- Show `sessionNotice` banner if present (e.g. session expired).
- If `authConfig.auth_mode === "dev_local"`:
  - Render a clean Dev Local Sign-In card with prefilled defaults (`email`: `"dev@localhost.local"`, `display_name`: `"Local Developer"`), editable inputs, and a `"Sign in (Local Dev)"` submit button (disabled while submitting).
  - Display a subtle `"Local Development Mode"` badge so it is visually unmistakable.
- If `authConfig.auth_mode === "google"`:
  - Conditionally wrap **only** in `<GoogleOAuthProvider clientId={authConfig.google_client_id}>` when `google_client_id` is non-null (otherwise show a configuration error banner).
  - Render `<GoogleLogin onSuccess={(res) => ...} onError={() => ...} />`; verify `res.credential` exists before calling `signInWithGoogle(res.credential)`.
- Display any `ApiError` detail clearly via `<ErrorBanner />`.

#### G. `src/auth/ProtectedRoute.tsx` & `src/components/AppLayout.tsx`
- `ProtectedRoute({ requireAdmin = false, children })`:
  - `"booting"` -> `<LoadingSpinner label="Checking session..." />`
  - `"boot_error"` -> Full-screen `<ErrorBanner />` with Retry button
  - `"unauthenticated"` -> `<Navigate to="/login" state={{ from: location.pathname + location.search }} replace />`
  - `requireAdmin && !user.is_admin` -> `<Navigate to="/games" replace />`
  - Otherwise render `children`.
- `AppLayout`:
  - Clean responsive top bar: Brand ("BoardGameRules"), Nav links (`Games` -> `/games`, `Saved History` -> `/history`, and `Admin Upload` -> `/admin` rendered **only** when `user.is_admin === true`), user `display_name` (and subtle `Admin` pill when `is_admin`), and `Sign Out` button.
  - `<main>` container rendering `<Outlet />`.

#### H. CI Integration (`.github/workflows/ci.yml`)
Add a second parallel job `frontend-quality-and-tests`:
- `runs-on: ubuntu-latest`, `timeout-minutes: 10`
- `actions/checkout@v4` (`persist-credentials: false`)
- `actions/setup-node@v4` with `node-version: "24"`, `cache: "npm"`, `cache-dependency-path: "frontend/package-lock.json"`
- `working-directory: frontend` steps:
  1. `npm ci`
  2. `npm run typecheck`
  3. `npm run lint`
  4. `npm run format:check`
  5. `npm run test`
  6. `npm run build`

### 4. Planned Automated Unit & Component Tests (`frontend/src/**/*.test.ts(x)`)

Follow AAA pattern and descriptive names (`should_<expected_result>_when_<condition>`):

1. `src/api/client.test.ts`:
   - `should_attach_bearer_token_and_json_content_type_when_authenticated_json_post`
   - `should_omit_content_type_header_when_request_body_is_form_data`
   - `should_omit_authorization_header_when_skip_auth_is_true`
   - `should_parse_string_detail_when_backend_returns_domain_error`
   - `should_parse_pydantic_validation_error_array_when_backend_returns_422`
   - `should_fallback_cleanly_when_error_response_is_non_json_html`
   - `should_invoke_on_unauthorized_callback_when_authenticated_request_returns_401`
   - `should_not_invoke_on_unauthorized_callback_when_skip_auth_request_returns_401`
   - `should_rethrow_abort_error_without_wrapping_when_signal_is_aborted`
2. `src/auth/tokenStorage.test.ts`:
   - `should_write_read_and_clear_token_in_session_storage`
   - `should_allow_safe_relative_redirect_paths_and_reject_external_or_protocol_relative_urls`
3. `src/auth/AuthContext.test.tsx`:
   - `should_restore_session_when_token_exists_and_auth_me_succeeds`
   - `should_clear_stale_token_and_show_unauthenticated_when_auth_me_returns_401`
   - `should_enter_boot_error_state_and_recover_when_retry_succeeds`
   - `should_clear_token_and_set_session_notice_when_authenticated_call_receives_401`
   - `should_clear_storage_and_call_google_logout_when_signing_out_in_google_mode`
4. `src/auth/LoginPage.test.tsx`:
   - `should_render_dev_local_form_and_sign_in_when_auth_mode_is_dev_local`
   - `should_display_error_banner_without_clearing_message_when_login_returns_401`
   - `should_render_google_sign_in_when_auth_mode_is_google_with_client_id`
5. `src/components/AppLayout.test.tsx`:
   - `should_hide_admin_nav_link_when_user_is_not_admin`
   - `should_show_admin_nav_link_when_user_is_admin`
   - `should_redirect_unauthenticated_user_to_login_preserving_safe_return_path`

### 5. Verification Commands
```bash
cd frontend
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
cd ..
uv run pytest
uv run ruff check .
uv run python scripts/collect_concepts.py --check
```
