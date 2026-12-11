# Task 11: Docker & Docker Compose Containerization

## Objective
Containerize the backend API, batch PDF processor, frontend UI, NoSQL database, and vector database for one-command local and production deployment.

## Requirements
- Create Cloud Run–compatible `Dockerfile` definitions (listening on `$PORT`, default `8080`, stateless) for the Python backend/batch worker and the React + TypeScript frontend.
- Create `docker-compose.yml` wiring together the backend API, batch ingestion worker (with mounted PDF drop volume), frontend, MongoDB, and Qdrant for local development.
- Provide `.env.example` documenting environment variables for both local Docker and GCP Cloud Run (MongoDB Atlas URI, Qdrant Cloud URL/API key, GCS bucket name, Vertex AI / Gemini API key, Google OAuth client ID).

---

## Technical Implementation Plan (Step 5 Handoff)

### Architectural Decisions & Guardrails (Incorporating Devil's Advocate Review)
1. **Single Multi-Stage Backend/Batch Image (`Dockerfile`)**:
   - Uses the **exact same** `python:3.14-slim-bookworm` base for both `builder` and `runtime` stages (prevents broken `.venv/bin/python` symlinks), copying only `/uv` from pinned `ghcr.io/astral-sh/uv:0.13.5`.
   - Sets `UV_PYTHON_DOWNLOADS=never`, `UV_COMPILE_BYTECODE=1`, `UV_LINK_MODE=copy`, copies `pyproject.toml`, `uv.lock`, and `README.md` (required by `pyproject.toml` `readme = "README.md"`), and runs `uv sync --locked --no-dev --no-install-project` followed by `uv sync --locked --no-dev --no-editable`.
   - Sets `ENV RULEBOOKS_DIR=/app/data/rulebooks` in `runtime` so `ApiSettings.rulebooks_dir` never falls back to a root-owned `.venv` path via `PROJECT_ROOT`.
   - Creates a non-root user `appuser` (`ARG APP_UID=1000`, `ARG APP_GID=1000`) owning `/app` and `/app/data/rulebooks/{incoming,processed,failed}`.
   - Two target stages share `runtime`:
     - **`batch`**: `ENTRYPOINT ["python", "-m", "boardgamerules.batch.cli"]` and `CMD ["--base-dir", "/app/data/rulebooks"]` (stateless single-pass default for GCP Cloud Run Jobs; easily overridden with `--poll-interval` in `docker-compose.yml`).
     - **`api`** (final default stage): `EXPOSE 8080`, Python stdlib `HEALTHCHECK` hitting `http://127.0.0.1:${PORT}/health` (reads `os.environ.get("PORT", "8080")` — no `curl` needed), and `CMD ["python", "-m", "boardgamerules.api.main"]` (reads `$PORT` default `8080`, binds `0.0.0.0`, receives `SIGTERM` cleanly as PID 1).
2. **Frontend SPA Image with Conditional Nginx `/api/` Proxy (`frontend/Dockerfile` + `frontend/docker/25-render-nginx-config.sh`)**:
   - Multi-stage: `node:24-alpine` (`npm ci`, optional `ARG VITE_API_BASE_URL=""`, `npm run build`) -> `nginxinc/nginx-unprivileged:1.27-alpine` (runs as non-root UID `101` out of the box).
   - Strict POSIX `/bin/sh` startup script copied with `--chmod=755` to `/docker-entrypoint.d/25-render-nginx-config.sh`:
     - Validates `PORT` (default `8080`, numeric `1..65535`).
     - Validates optional `BACKEND_ORIGIN` (default `""`): when non-empty, must match `^https?://[A-Za-z0-9._-]+(:[0-9]{1,5})?/?$` (blocks `;`, whitespace, paths, and config injection) and strips any trailing `/` so `proxy_pass ${origin};` preserves the `/api/...` path prefix.
     - Writes `${NGINX_CONF_PATH:-/etc/nginx/conf.d/default.conf}` (configurable path enables isolated unit testing).
     - Uses IPv4 `listen ${PORT};` (avoids startup failure on IPv6-disabled hosts), `server_tokens off;`, `location = /health` returning `200 '{"status":"ok"}'`, SPA fallback `try_files $uri $uri/ /index.html;`, immutable caching on `/assets/`, `no-cache` on `/index.html`, and Google OAuth–compatible security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`) repeated in every `location` block that sets `add_header` (preventing Nginx `add_header` inheritance loss).
     - Emits `location /api/` **only** when `BACKEND_ORIGIN` is non-empty, configured with `client_max_body_size 52m;`, `proxy_read_timeout 120s;`, `proxy_http_version 1.1;`, `proxy_request_buffering off;`, `proxy_ssl_server_name on;`, `proxy_set_header Host $proxy_host;`, `X-Forwarded-For`, and `X-Forwarded-Proto`. When `BACKEND_ORIGIN` is empty (Cloud Run static-only mode with `VITE_API_BASE_URL`), no upstream proxy block is rendered so Nginx starts cleanly with zero upstream DNS failures.
3. **Full-Stack `docker-compose.yml` (5 Services, Fresh-Clone Safe)**:
   - Preserves existing `mongodb` (`docker.io/library/mongo:8.0.4`, `GLIBC_TUNABLES=glibc.pthread.rseq=0`, volume `mongodb_data`) and `qdrant` (`docker.io/qdrant/qdrant:v1.13.4`, volume `qdrant_storage`) so `docker compose up -d mongodb qdrant` keeps working identically.
   - Adds healthchecks:
     - `mongodb`: `mongosh --quiet --eval "db.adminCommand('ping').ok"`
     - `qdrant`: `["CMD", "bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/6333 && printf 'GET /readyz HTTP/1.1\\r\\nHost: localhost\\r\\nConnection: close\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q '200'"]` (explicit `bash`, not `/bin/sh`).
   - Wires `backend` (`target: api`), `batch-worker` (`target: batch`, `command: ["--base-dir", "/app/data/rulebooks", "--poll-interval", "${BATCH_POLL_INTERVAL_SECONDS:-10}"]`), and `frontend` (`BACKEND_ORIGIN: "http://backend:8080"`).
   - Binds **all** host ports strictly to `127.0.0.1` (`27017`, `6333`, `6334`, `${BACKEND_PORT:-8080}:8080`, `${FRONTEND_PORT:-3000}:8080`).
   - Uses optional `env_file: [{ path: .env, required: false }]` AND explicitly sets container-network `environment:` defaults on **both** `backend` and `batch-worker` (`MONGODB_URI=mongodb://mongodb:27017`, `MONGODB_DATABASE=${MONGODB_DATABASE:-boardgamerules}`, `QDRANT_URL=http://qdrant:6333`, `QDRANT_API_KEY=""`, `QDRANT_COLLECTION_NAME=${QDRANT_COLLECTION_NAME:-rulebook_chunks}`, `QDRANT_VECTOR_SIZE=${QDRANT_VECTOR_SIZE:-768}`, `GEMINI_EMBEDDING_MODEL=${GEMINI_EMBEDDING_MODEL:-gemini-embedding-001}`, `RULEBOOKS_DIR=/app/data/rulebooks`, plus `PORT="8080"` and `CORS_ORIGINS` on `backend`). This guarantees fresh-clone `docker compose up` never crash-loops `batch-worker` or silently falls back to in-memory storage in `backend` — without weakening `RagSettings`'s required-field tests.
   - Passes `build.args: { APP_UID: "${APP_UID:-1000}", APP_GID: "${APP_GID:-1000}" }` and mounts `./data/rulebooks:/app/data/rulebooks` on `backend` and `batch-worker`.
   - `depends_on` uses `condition: service_healthy` (`backend` & `batch-worker` wait for `mongodb` + `qdrant`; `frontend` waits for `backend`).
4. **Do NOT Modify `RagSettings` or `ApiSettings` Defaults**:
   - Keep `src/boardgamerules/rag/config.py` and `src/boardgamerules/api/config.py` untouched so all existing fail-fast config tests pass unchanged.

---

### Exact Files to Create / Modify

1. **Create `Dockerfile`** (repo root)
   - Include `# CONCEPT: [System Design] Multi-Stage Non-Root Container Builds` comment.
   - Stages: `builder` (`python:3.14-slim-bookworm` + `uv:0.13.5`), `runtime` (`python:3.14-slim-bookworm`, non-root `appuser`), `batch`, and `api` (final default).
   - Note: During verification, confirm `python -c "import pymupdf"` succeeds inside the built image (install `libgomp1` in `runtime` only if `pymupdf`/`onnxruntime` requires it).

2. **Create `.dockerignore`** (repo root)
   - Exclude `.git`, `.github`, `.venv`, `.env`, `.env.*`, `data/`, `frontend/`, `tests/`, `tasks/`, `skills/`, `scripts/`, `docs/`, `.local_qdrant/`, `.pytest_cache/`, `.ruff_cache/`, `__pycache__/`, `*.py[cod]`, `dist/`, `build/`, `*.egg-info/`, `.idea/`, `.vscode/`.
   - Keep `README.md`, `pyproject.toml`, `uv.lock`, and `src/`.

3. **Create `frontend/Dockerfile`**
   - Include `# CONCEPT: [System Design] Immutable Static Frontend Bundle with Runtime Reverse Proxy` comment.
   - Stage 1 (`builder`): `node:24-alpine`, `npm ci`, `ARG VITE_API_BASE_URL=""`, `ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}`, `npm run build`.
   - Stage 2 (`runtime`): `nginxinc/nginx-unprivileged:1.27-alpine`, copy `/app/dist` to `/usr/share/nginx/html`, copy `--chmod=755 docker/25-render-nginx-config.sh /docker-entrypoint.d/25-render-nginx-config.sh`, `ENV PORT=8080 BACKEND_ORIGIN=""`, `EXPOSE 8080`, `HEALTHCHECK` via `wget -q -O /dev/null http://127.0.0.1:${PORT:-8080}/health || exit 1`.

4. **Create `frontend/.dockerignore`**
   - Exclude `node_modules`, `dist`, `.env`, `.env.*`, `coverage`, `*.tsbuildinfo`, `.git`, `.idea`, `.vscode`.

5. **Create `frontend/docker/25-render-nginx-config.sh`**
   - Executable (`chmod 755`), `#!/bin/sh`, `set -eu`.
   - Reads `PORT` (default `8080`), `BACKEND_ORIGIN` (default `""`), and `NGINX_CONF_PATH` (default `/etc/nginx/conf.d/default.conf`).
   - Validates `PORT` is digits only and `1 <= PORT <= 65535`.
   - Validates `BACKEND_ORIGIN` (if non-empty) matches `^https?://[A-Za-z0-9._-]+(:[0-9]{1,5})?/?$` and strips trailing `/`.
   - Emits `/etc/nginx/conf.d/default.conf` with security headers in `server` and repeated in `/assets/` and `/index.html`, `/health` JSON response, conditional `location /api/` reverse proxy, and SPA fallback.

6. **Update `docker-compose.yml`**
   - Include `# CONCEPT: [System Design] Local Multi-Container Orchestration with Health-Gated Dependencies` comment.
   - Define `mongodb`, `qdrant`, `backend`, `batch-worker`, and `frontend` services plus `qdrant_storage` and `mongodb_data` volumes as specified above.

7. **Update `.env.example`**
   - Organize clearly for **Local Docker / Host Dev** and **GCP Cloud Run Production**.
   - Document: `GEMINI_API_KEY`, `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL`, `GEMINI_SEARCH_MODEL`, `QDRANT_URL`, `QDRANT_API_KEY`, `QDRANT_COLLECTION_NAME`, `QDRANT_VECTOR_SIZE`, `MONGODB_URI`, `MONGODB_DATABASE`, `RULEBOOKS_DIR`, `GCS_RULEBOOKS_BUCKET`, `BATCH_POLL_INTERVAL_SECONDS`, `LOG_LEVEL`, `LOG_FORMAT`, `AUTH_MODE`, `GOOGLE_OAUTH_CLIENT_ID`, `AUTH_SECRET_KEY`, `ADMIN_EMAILS`, `CORS_ORIGINS` (including `http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173`), `PORT`, `BACKEND_PORT`, `FRONTEND_PORT`, `BACKEND_ORIGIN`.
   - Add an explicit note that `GEMINI_API_KEY` is still required for vector embeddings (`RagSettings` does not yet wire Vertex AI IAM; planned alongside GCS in Task 13) and note Cloud Run's 32 MiB HTTP/1.1 body limit when proxying uploads through Nginx.

8. **Update `pyproject.toml` & `uv.lock`**
   - Add `pyyaml>=6.0.2` to `[dependency-groups] dev` via `uv add --dev pyyaml` so `tests/unit/test_container_config.py` has an explicit dev dependency rather than relying on `pymupdf`'s transitive dependency.

9. **Update `README.md`**
   - Add a concise **Docker Compose (Full Stack)** section (`docker compose up --build`, URLs for frontend `http://localhost:3000`, backend `http://localhost:8080`, Qdrant dashboard `http://localhost:6333/dashboard`, and dropping PDFs into `data/rulebooks/incoming/`).

10. **Create `tests/unit/test_container_config.py`**
    - Follow AAA pattern and `test_should_<expected>_when_<condition>` naming:
      1. `test_should_exclude_secrets_and_local_artifacts_when_reading_dockerignore_files`
      2. `test_should_configure_non_root_cloud_run_defaults_when_inspecting_dockerfiles`
      3. `test_should_wire_all_five_services_healthchecks_and_loopback_ports_when_parsing_docker_compose`
      4. `test_should_document_local_docker_and_gcp_cloud_run_variables_when_parsing_env_example`
      5. `test_should_render_nginx_proxy_config_and_strip_trailing_slash_when_backend_origin_is_set`
      6. `test_should_render_static_spa_nginx_config_when_backend_origin_is_empty`
      7. `test_should_fail_fast_when_nginx_entrypoint_receives_invalid_port_or_backend_origin` (parametrized across `PORT=0`, `PORT=70000`, `PORT=abc`, `BACKEND_ORIGIN="http://backend:8080; return 200;"`, `BACKEND_ORIGIN="http://backend:8080/api"`, `BACKEND_ORIGIN="ftp://backend:8080"`)

---

### Verification Steps (Step 5)
1. Run offline quality gates:
   ```bash
   uv run pytest
   uv run ruff check --fix .
   uv run ruff format .
   uv run ruff check .
   uv run ruff format --check .
   uv run python scripts/collect_concepts.py --check
   ```
2. Validate Compose schema & interpolation:
   ```bash
   docker compose config --quiet
   ```
3. (If Docker daemon is available locally) Build images (`docker build .`, `docker build --target batch .`, `docker build ./frontend`) and verify `python -c "import boardgamerules, pymupdf"` succeeds inside the built backend image.
4. Proceed to **Step 6 (Stage 1 AI Security & Clean Code PR Review)** in `skills/task-workflow/SKILL.md`.

