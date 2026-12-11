# Task 20: Frontend Content-Security-Policy Header

## Objective
Add a strict `Content-Security-Policy` (CSP) header to the production nginx config that serves the React frontend. The security audit of `master` (backend and frontend) found this as the only verified issue (Medium). No active XSS sink exists today: React escapes JSX, `MarkdownContent.tsx` uses `skipHtml` and `toSafeHttpUrl`, and cover images are restricted to base64 JPEG/PNG data URIs. However, the session JWT lives in `window.sessionStorage` (`bgr_session_token` in `frontend/src/auth/tokenStorage.ts`). Without a CSP, any future or dependency-level XSS could read that token and send it to an attacker's server. A CSP is the defense-in-depth layer that blocks this.

## Requirements
- Add `add_header Content-Security-Policy "..." always;` in `frontend/docker/25-render-nginx-config.sh` to the `server` block (lines ~46-49) **and** repeat it in `location /assets/` (~78-82) and `location = /index.html` (~87-91). In nginx, a `location` that declares its own `add_header` drops every header inherited from `server`.
- Start from this policy and adjust only if Google Sign-In or the app needs it:
  `default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/`
  (no `'unsafe-inline'` or `'unsafe-eval'` in `script-src`).
- When the SPA calls a backend on a separate origin (`VITE_API_BASE_URL` set and `BACKEND_ORIGIN` empty, e.g. on Cloud Run), append a validated API origin to `connect-src` from an env var, rejecting values that are not a plain `https://host[:port]` origin.
- Check that `frontend/index.html` and the Vite build output need no inline scripts or styles that the policy would block. Note whether Tailwind or `react-markdown` inject inline `style` attributes; if they do, add `style-src-attr` rules.
- Manually verify with `docker compose up --build`: the app loads, `dev_local` login and Google Sign-In (when configured) both work, Quick Recap, Q&A and history work, and the browser console shows no CSP violations.
- Add an automated check (e.g. a shell or pytest test that renders the nginx config) asserting that the CSP header appears in all three header-emitting blocks.
- Document the CSP and how to extend it in `DESIGN.md`, and add a `# CONCEPT: [System Design] Content-Security-Policy (Defense in Depth)` style annotation where appropriate, then regenerate `CONCEPTS.md`.

## Audit Reference
- Ran on 2026-12-11 against `master` (`334b95d`) using `scripts/master-security-audit.py` (backend and config: 75 files, 20 batches) plus a frontend variant (50 files, 13 batches).
- Backend, config and CI: **CLEAN** (no findings).
- Frontend: 1 verified finding, **Medium**: missing `Content-Security-Policy` header in `frontend/docker/25-render-nginx-config.sh`. No false positives were removed.
