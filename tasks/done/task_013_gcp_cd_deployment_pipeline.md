# Task 13: GCP Cloud Run CD Deployment Pipeline

## Objective
Create a GitHub Actions Continuous Deployment (CD) workflow to build Docker images, push them to Google Artifact Registry, and deploy to GCP Cloud Run Services & Jobs, backed by Google Cloud Storage (`GcsPdfStorage`), Vertex AI embeddings, and a default-deny login email allowlist.

## Requirements
- Implement the Google Cloud Storage `PdfStorage` adapter (`GcsPdfStorage`) for stateless Cloud Run Job PDF ingestion and Backend API uploads.
- Enforce a default-deny allowed email list (`ALLOWED_EMAILS`, enabled by default via `ENFORCE_EMAIL_ALLOWLIST=true`) controlling who can log in and maintain active sessions.
- Create `.github/workflows/deploy-gcp.yml` to build and push backend, frontend, and batch worker images to Google Artifact Registry.
- Deploy containers to GCP Cloud Run Services (Backend API + Frontend Nginx proxy) and Cloud Run Jobs (Batch PDF Worker).
- Configure keyless authentication using GCP Workload Identity Federation (OIDC) instead of static service account keys.
- Write a complete step-by-step GCP setup guide (`docs/gcp-deployment.md`) documenting all required GCP commands, IAM roles, OIDC WIF setup, Secret Manager secrets, Google OAuth configuration, and GitHub variables.

---

## Technical Implementation Plan (Step 5 Handoff)

### Architectural Decisions & Guardrails (Approved in Design Mode)
1. **Frontend <-> Backend Routing on Cloud Run — Same-Origin Nginx Proxy**:
   - Build the frontend container once with `VITE_API_BASE_URL=""` (environment-agnostic immutable image).
   - Deploy Backend API Cloud Run Service first -> capture `BACKEND_URL` -> deploy Frontend Cloud Run Service with `BACKEND_ORIGIN=${BACKEND_URL}` and `CSP_CONNECT_ORIGIN=""`.
   - Avoids CORS preflight chicken-and-egg and 2-pass backend redeploys. Still fix `CORSMiddleware` in `app.py` to include `"DELETE"` in `allow_methods` so cross-origin `DELETE /api/v1/history/{entry_id}` also works cleanly in local Vite dev or custom-domain deployments.
2. **AI Authentication Mode on Cloud Run — Vertex AI IAM Default + `GEMINI_API_KEY` Toggle**:
   - `deploy-gcp.yml` defaults `GOOGLE_GENAI_USE_VERTEXAI` to `"true"` (keyless IAM via `roles/aiplatform.user`) and uses a separate `VERTEX_AI_LOCATION` variable (never assuming Cloud Run's `GCP_REGION`, e.g., `europe-north1`, hosts Vertex AI Gemini models).
   - When `vars.GOOGLE_GENAI_USE_VERTEXAI == 'false'`, `deploy-gcp.yml` mounts `GEMINI_API_KEY=gemini-api-key:latest` from Secret Manager via `--set-secrets` (declarative replace, never colliding with `--env-vars-file`).
   - Add Vertex AI support (`GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`) to `RagSettings` and `AiSettings` so both text generation and vector embeddings work seamlessly on Vertex AI IAM and local `.env` files.
3. **Default-Deny Login Email Allowlist (`ENFORCE_EMAIL_ALLOWLIST=true` by Default)**:
   - `ApiSettings` adds `enforce_email_allowlist: bool = True` and `allowed_emails: CommaSeparatedTuple = ()`.
   - Permitted login emails = `frozenset(settings.allowed_emails) | frozenset(settings.admin_emails)` (admins are always permitted so they cannot lock themselves out).
   - Enforced in `AuthService` across **all three entry points**:
     1. `login_with_google()` — checked **before** `_upsert_user()` so unauthorized users are never written to MongoDB.
     2. `login_dev_local()` — enforced when `ALLOWED_EMAILS`/`ADMIN_EMAILS` is configured; still allows zero-config local dev when both are empty in `AUTH_MODE=dev_local`.
     3. `get_authenticated_user()` — checked after loading `profile` from DB so removing an email immediately revokes active JWTs on the next request.
   - **Fail-closed**: In `AUTH_MODE=google`, if `ENFORCE_EMAIL_ALLOWLIST=true` and both `ALLOWED_EMAILS` and `ADMIN_EMAILS` are empty, every login is rejected with HTTP `403` (`AuthorizationError("Your account is not authorized to access this application.")`), logging only safe non-PII fields (`auth_mode`, `reason="email_not_allowlisted"`). Set `ENFORCE_EMAIL_ALLOWLIST=false` to allow any verified Google account.
4. **Fail-Fast Cloud Runtime Guards (Backend Service & Batch Job)**:
   - Backend API (`K_SERVICE` or `K_REVISION` present): fail fast with `DomainValidationError` if `GCS_RULEBOOKS_BUCKET` is unset.
   - Batch Worker Job (`CLOUD_RUN_JOB` present): fail fast with `DomainValidationError` if `gcs_bucket` is unset, `MONGODB_URI`/`MONGODB_DATABASE` is missing, or neither `use_vertexai` nor `gemini_api_key` is set (prevents silent fallback to ephemeral disk, `InMemoryNoSqlRepository`, or `DeterministicEmbeddingProvider`).
5. **Cloud Run HTTP/1.1 32 MiB Body Limit**:
   - Because `uvicorn` serves HTTP/1.1, Cloud Run enforces a 32 MiB request body cap. Set `MAX_UPLOAD_PDF_BYTES="30408704"` (~29 MiB, leaving room for multipart framing) in `deploy-gcp.yml` so FastAPI returns a clean JSON `413` instead of a raw Cloud Run HTML `413`.

---

### Exact File & Symbol Specifications

#### 1. Dependencies: `pyproject.toml` & `uv.lock`
- Add `"google-cloud-storage>=3.0.0"` to `[project] dependencies` via `uv add google-cloud-storage` (updates `pyproject.toml` and `uv.lock`).

#### 2. Local Storage Shared Constants & Validator: `src/boardgamerules/batch/storage.py`
- Keep this module **100% free of `google-cloud-storage` imports** (prevents circular imports).
- Promote folder constants and incoming key validator to public module symbols (and keep `LocalPdfStorage` behavior identical):
  - `INCOMING_DIR_NAME = "incoming"`
  - `PROCESSED_DIR_NAME = "processed"`
  - `FAILED_DIR_NAME = "failed"`
  - `def require_incoming_pdf_key(file_key: str) -> None:` (validates via `validate_safe_file_key(file_key)`, enforces exactly 2 POSIX path segments `incoming/<filename>.pdf` with case-insensitive `.pdf` suffix, raises `DomainValidationError` otherwise).

#### 3. GCS Storage Adapter & Factory: `src/boardgamerules/batch/gcs_storage.py` (New)
- **Stepdown Rule & Import Aliasing (`AGENTS.md` §1.1 & §1.9)**:
  - Non-shadowing imports:
    ```python
    from google.api_core import exceptions as gcp_exceptions
    from google.auth import exceptions as gcp_auth_exceptions
    from google.cloud import storage as gcs_storage
    from requests import exceptions as requests_exceptions
    ```
  - Top of file: module docstring, imports, `logger = logging.getLogger(__name__)`, `GcsPdfStorage`, `create_pdf_storage`.
  - Bottom of file: private regex/constants (`_GCS_BUCKET_NAME_PATTERN`, `_GCS_TRANSPORT_ERRORS`) and private helpers (`_validate_bucket_name`, `_is_incoming_pdf_blob`, `_build_destination_key`).
- **Required `# CONCEPT:` Tag** (plain everyday English):
  ```python
  # CONCEPT: [System Design] Cloud-Native Blob Storage & Conditional Atomic Create
  # Cloud Run containers wipe their local disk whenever they stop, so PDFs must live in a
  # shared Google Cloud Storage bucket instead of a local folder. Passing if_generation_match=0
  # tells GCS to reject the upload automatically if a file already exists at that path, matching
  # the overwrite protection of local atomic links without needing a separate lock server.
  ```
- **Class `GcsPdfStorage(PdfStorage)`**:
  - `__init__(self, bucket_name: str, client: Any | None = None) -> None`
    - Validates `bucket_name` via `_validate_bucket_name(bucket_name)`:
      - Rejects blank strings, `gs://` prefixes (with explicit hint to pass bucket name only), `..`, or strings not matching `^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$` with `DomainValidationError`.
    - Eagerly initializes `self._client = client if client is not None else gcs_storage.Client()` (fails fast on missing ADC credentials at startup; avoids lazy-init concurrency races).
    - Stores `self._bucket_name = validated_bucket` and `self._bucket = self._client.bucket(self._bucket_name)`.
  - `async def list_unprocessed_keys(self) -> tuple[str, ...]`:
    - Calls `await asyncio.to_thread(self._list_incoming_pdf_keys)`.
    - `_list_incoming_pdf_keys(self)` calls `self._client.list_blobs(self._bucket_name, prefix=f"{INCOMING_DIR_NAME}/", delimiter="/")` and **materializes, filters (`_is_incoming_pdf_blob(blob.name)`), and sorts the list inside the sync helper** (never iterates `HTTPIterator` on the event loop).
  - `async def read_pdf_bytes(self, file_key: str) -> bytes`:
    - Calls `validate_safe_file_key(file_key)` then `await asyncio.to_thread(self._download_blob_bytes, file_key)`.
    - Maps `gcp_exceptions.NotFound` -> `StorageOperationError(f"PDF file '{file_key}' does not exist.")`.
  - `async def save_incoming_pdf(self, file_key: str, pdf_bytes: bytes) -> None`:
    - If `not pdf_bytes`: raise `DomainValidationError("pdf_bytes cannot be empty.")`.
    - Calls `require_incoming_pdf_key(file_key)`.
    - Calls `await asyncio.to_thread(self._upload_blob_atomically, file_key, pdf_bytes)`:
      - `blob = self._bucket.blob(file_key)`
      - `blob.upload_from_string(pdf_bytes, content_type="application/pdf", if_generation_match=0)`
      - Maps `gcp_exceptions.PreconditionFailed` -> `StorageOperationError(f"PDF file '{file_key}' already exists.")`.
    - Logs `DEBUG`: `"Saved incoming PDF object to GCS"` with `extra={"bucket": self._bucket_name, "file_key": file_key, "byte_count": len(pdf_bytes)}`.
  - `async def move_to_processed(self, file_key: str) -> None` -> `await self._move_to_folder(file_key, PROCESSED_DIR_NAME)`.
  - `async def move_to_failed(self, file_key: str) -> None` -> `await self._move_to_folder(file_key, FAILED_DIR_NAME)`.
  - `async def _move_to_folder(self, file_key: str, target_folder: str) -> None`:
    - Calls `validate_safe_file_key(file_key)`.
    - Computes `destination_key = _build_destination_key(file_key, target_folder)` (`f"{target_folder}/{PurePosixPath(file_key).name}"`).
    - Calls `await asyncio.to_thread(self._move_blob, file_key, destination_key)`.
    - Inside `_move_blob`:
      - `source_blob = self._bucket.blob(file_key)`
      - If `file_key == destination_key`: check `if not source_blob.exists(): raise StorageOperationError(f"Cannot move missing PDF file '{file_key}'.")` and return.
      - Otherwise: `self._bucket.copy_blob(source_blob, self._bucket, destination_key)` then `source_blob.delete()`.
      - Maps `gcp_exceptions.NotFound` -> `StorageOperationError(f"Cannot move missing PDF file '{file_key}'.")`.
    - Logs `DEBUG`: `"Moved PDF object in GCS"` with `extra={"bucket": self._bucket_name, "file_key": file_key, "destination_folder": target_folder}`.
  - **Unified GCS Error Boundary**:
    - Every sync helper catches `_GCS_TRANSPORT_ERRORS = (gcp_exceptions.GoogleAPIError, gcp_exceptions.RetryError, gcp_auth_exceptions.GoogleAuthError, requests_exceptions.RequestException)` and wraps them into `StorageOperationError(...) from exc`.
- **Factory Function**:
  ```python
  def create_pdf_storage(
      *,
      base_dir: Path,
      gcs_bucket: str | None = None,
      gcs_client: Any | None = None,
  ) -> PdfStorage:
  ```
  - If `gcs_bucket` is non-empty (after `.strip()`): returns `GcsPdfStorage(bucket_name=gcs_bucket.strip(), client=gcs_client)`.
  - Otherwise: returns `LocalPdfStorage(base_dir=base_dir)`.
- **Exports (`src/boardgamerules/batch/__init__.py`)**:
  - Export `GcsPdfStorage` and `create_pdf_storage` alongside existing exports.

#### 4. Vertex AI Embeddings & Client Wiring: `src/boardgamerules/rag/config.py`, `src/boardgamerules/ai/config.py`, `src/boardgamerules/ai/generator.py`
- **`src/boardgamerules/rag/config.py`**:
  - Add to `RagSettings`:
    - `use_vertexai: bool = Field(default=False, validation_alias=AliasChoices("GOOGLE_GENAI_USE_VERTEXAI", "use_vertexai"))`
    - `google_cloud_project: OptionalStr = None`
    - `google_cloud_location: OptionalStr = None`
  - Update `create_embedding_provider_from_settings(settings: RagSettings) -> EmbeddingProvider`:
    - If `settings.use_vertexai`: build `genai.Client(**client_kwargs)` where `client_kwargs = {"vertexai": True}` plus optional `"project"` / `"location"` when set on `settings`, returning `GeminiEmbeddingProvider(client=genai_client, model=settings.gemini_embedding_model, output_dimensionality=settings.qdrant_vector_size)`.
    - Else if `settings.gemini_api_key`: `genai.Client(api_key=settings.gemini_api_key)` -> `GeminiEmbeddingProvider(...)`.
    - Else: `DeterministicEmbeddingProvider(vector_size=settings.qdrant_vector_size)`.
- **`src/boardgamerules/ai/config.py`** & **`src/boardgamerules/ai/generator.py`**:
  - Add `google_cloud_project: OptionalStr = None` and `google_cloud_location: OptionalStr = None` to `AiSettings`.
  - In `create_gemini_ai_generator(settings: AiSettings)`, pass optional `project` / `location` kwargs to `genai.Client(vertexai=True, ...)` when set on `settings` (matching `rag/config.py`).

#### 5. Batch CLI GCS Wiring & Cloud Run Job Fail-Fast Guard: `src/boardgamerules/batch/cli.py`
- Add focused `class BatchStorageSettings(BaseAppSettings):` with `gcs_rulebooks_bucket: OptionalStr = None` (preserves SRP — do not add GCS fields to `RagSettings`).
- Update `parse_batch_cli_args`: add optional `--gcs-bucket` (`type=str`, `default=None`, help text noting precedence over `GCS_RULEBOOKS_BUCKET` and `--base-dir`).
- Update `main`: pass `gcs_bucket=args.gcs_bucket` to `run_batch_worker`.
- Update `run_batch_worker(base_dir: Path, poll_interval: float, gcs_bucket: str | None = None) -> BatchIngestionResult`:
  - Call `run_batch_once(base_dir=base_dir, gcs_bucket=gcs_bucket)` (update `fake_run_batch_once` signature in `tests/unit/test_pdf_batch_ingestor.py` accordingly).
  - Log `extra={"storage_backend": "gcs" if resolved_bucket else "local", "poll_interval_seconds": poll_interval}` (plus `gcs_bucket` or `base_dir`).
- Update `run_batch_once(base_dir: Path = _DEFAULT_RULEBOOKS_DIR, settings: RagSettings | None = None, gcs_bucket: str | None = None, storage_settings: BatchStorageSettings | None = None) -> BatchIngestionResult`:
  - Resolve `resolved_settings = settings or RagSettings.from_env()`.
  - Resolve `resolved_gcs_bucket = _resolve_gcs_bucket(gcs_bucket, storage_settings, load_env=(settings is None))` so explicit unit tests passing `settings=RagSettings(...)` remain isolated from a developer's local `.env` unless `gcs_bucket` or `storage_settings` is explicitly passed.
  - Call `assert_safe_cloud_run_job_config(settings=resolved_settings, gcs_bucket=resolved_gcs_bucket)` before opening clients:
    - When `CLOUD_RUN_JOB` is set in `os.environ` (or injected `environ`):
      - Raise `DomainValidationError` if `not gcs_bucket`.
      - Raise `DomainValidationError` if `not settings.mongodb_uri or not settings.mongodb_database`.
      - Raise `DomainValidationError` if `not settings.use_vertexai and not settings.gemini_api_key`.
  - Pass `storage=create_pdf_storage(base_dir=base_dir, gcs_bucket=resolved_gcs_bucket)` in `_create_ingestor`.

#### 6. API Settings, Default-Deny Email Allowlist & App Wiring: `src/boardgamerules/api/{config.py,auth.py,app.py}`
- **`src/boardgamerules/api/config.py`**:
  - Add fields to `ApiSettings`:
    - `allowed_emails: CommaSeparatedTuple = ()`
    - `enforce_email_allowlist: bool = True`
    - `gcs_rulebooks_bucket: OptionalStr = None`
  - Extend `@field_validator("admin_emails", "allowed_emails")` (`_normalize_email_list`): strip, lowercase, verify non-empty `local_part` and `domain_part`, single `@`, no whitespace or control characters, deduplicate preserving order.
  - Add `assert_safe_cloud_runtime_storage(settings: ApiSettings, environ: Mapping[str, str] | None = None) -> None`:
    - Checks `("K_SERVICE", "K_REVISION")` in `environ` (default `os.environ`).
    - If detected and `not settings.gcs_rulebooks_bucket`: raises `DomainValidationError("GCS_RULEBOOKS_BUCKET is required in Cloud Run services (detected: ...).")`.
- **`src/boardgamerules/api/auth.py`**:
  - Add `# CONCEPT: [System Design] Default-Deny Login Allowlist (Fail-Closed Access Control)` above `AuthService` (or its allowlist enforcement method).
  - In `AuthService.__init__`: compute `self._permitted_login_emails = frozenset(settings.allowed_emails) | frozenset(settings.admin_emails)`.
  - Add `_assert_email_allowed(self, email: str, *, auth_mode: AuthMode) -> None`:
    - If `not self._settings.enforce_email_allowlist`: return.
    - If `self._settings.auth_mode == AuthMode.DEV_LOCAL and not self._permitted_login_emails`: return.
    - If `email.strip().lower() not in self._permitted_login_emails`:
      - Log `logger.warning("Blocked unauthorized login or session request", extra={"auth_mode": auth_mode.value, "reason": "email_not_allowlisted"})` (never log email PII).
      - Raise `AuthorizationError("Your account is not authorized to access this application.")`.
  - Call `self._assert_email_allowed(...)` in:
    - `login_with_google()` — immediately after `verify_id_token`, **before** `_upsert_user()`.
    - `login_dev_local()` — immediately after `_build_dev_local_identity`, **before** `_upsert_user()`.
    - `get_authenticated_user()` — immediately after loading `profile`, before returning `profile`.
- **`src/boardgamerules/api/app.py`**:
  - In `_configure_middlewares`: change `allow_methods=["GET", "POST", "OPTIONS"]` -> `allow_methods=["GET", "POST", "DELETE", "OPTIONS"]`.
  - In `_load_runtime_settings`:
    - Call `assert_safe_cloud_runtime_storage(api_settings)`.
    - If `api_settings.auth_mode == AuthMode.GOOGLE and api_settings.enforce_email_allowlist and not (api_settings.allowed_emails or api_settings.admin_emails)`: log a `WARNING` (`"Running in google auth mode with ENFORCE_EMAIL_ALLOWLIST=true and no ALLOWED_EMAILS or ADMIN_EMAILS configured; all logins will be denied"` with `extra={"auth_mode": str(api_settings.auth_mode)}`).
  - In `_assemble_app_dependencies`: replace `LocalPdfStorage(base_dir=runtime_settings.api.rulebooks_dir)` with `create_pdf_storage(base_dir=runtime_settings.api.rulebooks_dir, gcs_bucket=runtime_settings.api.gcs_rulebooks_bucket)`.

#### 7. GitHub Actions Keyless CD Workflow: `.github/workflows/deploy-gcp.yml` (New)
- **Triggers**:
  - `workflow_run`: `workflows: ["CI"]`, `types: [completed]`, `branches: [master]`
  - `workflow_dispatch`: no inputs (always deploys all 3 workloads in lockstep to prevent drift)
- **Top-level Security & Concurrency**:
  - `permissions: { contents: read }`
  - `concurrency: { group: deploy-gcp-production, cancel-in-progress: false }`
  - Include `# CONCEPT:`-style YAML comments explaining Keyless OIDC WIF, Immutable Digest Pinning, and Non-Cancelling CD Concurrency.
- **Single Cohesive `deploy` Job** (shares Buildx GHA layer cache between `backend` and `batch-worker` and avoids artifact handoff boilerplate):
  - `if: github.event_name == 'workflow_dispatch' || github.event.workflow_run.conclusion == 'success'`
  - `runs-on: ubuntu-latest`, `timeout-minutes: 25`, `environment: production`
  - `permissions: { contents: read, id-token: write }`
  - Steps:
    1. **Checkout** (`actions/checkout@v4`) with `ref: ${{ github.event.workflow_run.head_sha || github.sha }}` and `persist-credentials: false`.
    2. **Validate required deployment variables** (pure env-var shell check — zero `${{ vars.* }}` inside `run:`):
       - Checks required non-empty vars: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOYER_SERVICE_ACCOUNT`, `GCP_ARTIFACT_REGISTRY_REPO`, `GCS_RULEBOOKS_BUCKET`, `GOOGLE_OAUTH_CLIENT_ID`, `QDRANT_URL`.
       - Checks allowlist safety: if `ENFORCE_EMAIL_ALLOWLIST` (default `"true"`) != `"false"` and both `ALLOWED_EMAILS` and `ADMIN_EMAILS` are empty -> fail fast with actionable error message.
    3. **Authenticate to GCP via Keyless OIDC** (`google-github-actions/auth@v2` with `workload_identity_provider` + `service_account`, NO static keys).
    4. **Set up `gcloud` CLI** (`google-github-actions/setup-gcloud@v2`).
    5. **Configure Docker for Artifact Registry** (`docker/login-action@v3` or `gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet`).
    6. **Set up Docker Buildx** (`docker/setup-buildx-action@v3`).
    7. **Build & Push 3 Images (`--platform linux/amd64`, GHA layer cache, tagged with resolved commit SHA, capturing immutable digests)**:
       - `backend`: context `.`, file `Dockerfile`, target `api` -> `${REGISTRY}/backend:${IMAGE_TAG}` (captures `steps.build-backend.outputs.digest`)
       - `batch-worker`: context `.`, file `Dockerfile`, target `batch` -> `${REGISTRY}/batch-worker:${IMAGE_TAG}` (captures `steps.build-batch.outputs.digest`)
       - `frontend`: context `./frontend`, file `frontend/Dockerfile`, `build-args: VITE_API_BASE_URL=` -> `${REGISTRY}/frontend:${IMAGE_TAG}` (captures `steps.build-frontend.outputs.digest`)
    8. **Generate Safe YAML `--env-vars-file` Files via `python3 -c` + `json.dumps`** (immune to YAML injection, gcloud string typing, and commas in `ADMIN_EMAILS`/`ALLOWED_EMAILS`/`CORS_ORIGINS`; never sets reserved `PORT`):
       - `backend-env.yaml`: `AUTH_MODE="google"`, `ENFORCE_EMAIL_ALLOWLIST` (default `"true"`), `ALLOWED_EMAILS`, `ADMIN_EMAILS`, `GOOGLE_OAUTH_CLIENT_ID`, `CORS_ORIGINS` (optional override; safe default when same-origin), `LOG_FORMAT="json"`, `LOG_LEVEL` (default `"INFO"`), `MONGODB_DATABASE` (default `"boardgamerules"`), `QDRANT_URL`, `QDRANT_COLLECTION_NAME` (default `"rulebook_chunks"`), `QDRANT_VECTOR_SIZE` (default `"768"`), `GEMINI_MODEL` (default `"gemini-3.5-flash-lite"`), `GEMINI_EMBEDDING_MODEL` (default `"gemini-embedding-001"`), `GOOGLE_GENAI_USE_VERTEXAI` (default `"true"`), `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION` (`VERTEX_AI_LOCATION` default `"europe-west4"`), `GCS_RULEBOOKS_BUCKET`, `MAX_UPLOAD_PDF_BYTES` (`"30408704"`).
       - `batch-env.yaml`: `LOG_FORMAT="json"`, `LOG_LEVEL`, `MONGODB_DATABASE`, `QDRANT_URL`, `QDRANT_COLLECTION_NAME`, `QDRANT_VECTOR_SIZE`, `GEMINI_EMBEDDING_MODEL`, `GOOGLE_GENAI_USE_VERTEXAI`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GCS_RULEBOOKS_BUCKET`.
    9. **Deploy Backend Cloud Run Service** (`gcloud run deploy` using `backend@${BACKEND_DIGEST}`, `--service-account`, `--env-vars-file backend-env.yaml`, declarative `--set-secrets` for `MONGODB_URI`, `QDRANT_API_KEY`, `AUTH_SECRET_KEY`, plus `GEMINI_API_KEY` only when `GOOGLE_GENAI_USE_VERTEXAI=false`, `--memory=1Gi`, `--cpu=1`, `--min-instances=0`, `--max-instances=2`, `--timeout=120s`, `--allow-unauthenticated`) -> capture `BACKEND_URL` via `gcloud run services describe --format='value(status.url)'`.
    10. **Deploy Frontend Cloud Run Service** (`gcloud run deploy` using `frontend@${FRONTEND_DIGEST}`, `--service-account`, generated `frontend-env.yaml` containing `BACKEND_ORIGIN="${BACKEND_URL}"` and `CSP_CONNECT_ORIGIN=""`, `--memory=256Mi`, `--cpu=1`, `--min-instances=0`, `--max-instances=2`, `--allow-unauthenticated`) -> capture `FRONTEND_URL`.
    11. **Deploy Batch Worker Cloud Run Job** (`gcloud run jobs deploy` using `batch-worker@${BATCH_DIGEST}`, `--service-account`, `--env-vars-file batch-env.yaml`, declarative `--set-secrets` for `MONGODB_URI`, `QDRANT_API_KEY`, plus `GEMINI_API_KEY` only when `GOOGLE_GENAI_USE_VERTEXAI=false` — **never** `AUTH_SECRET_KEY`, `--memory=1Gi`, `--cpu=1`, `--task-timeout=900s`, `--max-retries=1`).
    12. **Post-Deploy Health Smoke Checks**: `curl -fsS --retry 3 --retry-delay 5 "${BACKEND_URL}/health"` and `curl -fsS --retry 3 --retry-delay 5 "${FRONTEND_URL}/health"`.

#### 8. Documentation & Environment Files
- **Create `docs/gcp-deployment.md`**:
  - Complete step-by-step GCP setup runbook:
    1. Architecture & traffic flow (Mermaid diagram).
    2. Prerequisites (GCP project with billing, MongoDB Atlas cluster, Qdrant Cloud cluster, Google OAuth 2.0 Client ID).
    3. Step 1: Shell variables & enabling GCP APIs.
    4. Step 2: Artifact Registry Docker repository + free-tier cleanup policy (`delete-old-untagged` / keep last N).
    5. Step 3: GCS rulebooks bucket (`--uniform-bucket-level-access`, `--public-access-prevention`).
    6. Step 4: 4 least-privilege Service Accounts (`github-deployer`, `boardgamerules-api`, `boardgamerules-batch`, `boardgamerules-frontend`) + exact IAM bindings (`roles/artifactregistry.writer`, `roles/run.developer`, scoped per-SA `roles/iam.serviceAccountUser`, bucket-level `roles/storage.objectCreator` for API vs `roles/storage.objectUser` for Batch, `roles/aiplatform.user` when using Vertex AI).
    7. Step 5: Keyless GitHub OIDC Workload Identity Pool & Provider with hardened `attribute-condition` (`assertion.repository == '<OWNER>/<REPO>' && assertion.ref == 'refs/heads/master'`).
    8. Step 6: Secret Manager secrets (`mongodb-uri`, `qdrant-api-key`, `auth-secret-key`, optional `gemini-api-key`) + per-secret `roles/secretmanager.secretAccessor` bindings (excluding `auth-secret-key` from Batch SA).
    9. Step 7: Google OAuth 2.0 Client ID & Authorized JavaScript Origins (adding the Cloud Run Frontend URL after first deploy).
    10. Step 8: GitHub Repository Variables & `production` Environment table (including `ENFORCE_EMAIL_ALLOWLIST`, `ALLOWED_EMAILS`, `ADMIN_EMAILS`, `VERTEX_AI_LOCATION`, and how to add/revoke users).
    11. Step 9: External DB networking notes (MongoDB Atlas IP allowlist vs Serverless VPC + Cloud NAT; Qdrant Cloud), optional Cloud Scheduler for Batch Job, and manual `gcloud run jobs execute`.
    12. Step 10: First deployment & verification checklist.
- **Update `.env.example`**:
  - Remove outdated "planned for Task 13" note on Vertex AI embeddings.
  - Add `ENFORCE_EMAIL_ALLOWLIST="true"` and `ALLOWED_EMAILS=""` with clear comments.
  - Note `MAX_UPLOAD_PDF_BYTES` / Cloud Run 32 MiB HTTP/1.1 body cap applies to `uvicorn` directly.
- **Update `README.md`**: Link `docs/gcp-deployment.md` under Documentation & Links.
- **Regenerate `CONCEPTS.md`**: Run `uv run python scripts/collect_concepts.py`.

---

### Planned Unit & Integration Test Cases

1. **New: `tests/unit/test_gcs_pdf_storage.py`**:
   - `test_should_list_read_and_move_pdfs_to_processed_and_failed_in_gcs_storage`
   - `test_should_filter_non_pdf_nested_and_placeholder_blobs_when_listing_gcs_keys`
   - `test_should_reject_invalid_bucket_names_and_unsafe_file_keys_in_gcs_storage`
   - `test_should_save_incoming_pdf_with_conditional_create_and_reject_overwrites_or_empty_bytes`
   - `test_should_wrap_gcs_not_found_auth_retry_and_request_errors_as_storage_operation_error`
   - `test_should_verify_existence_when_moving_gcs_blob_to_same_key`
   - `test_should_select_gcs_or_local_storage_when_calling_create_pdf_storage`

2. **New: `tests/unit/test_deploy_workflow.py`** (remember PyYAML parses `on:` as boolean `True`):
   - `test_should_configure_keyless_oidc_permissions_and_non_cancelling_concurrency_in_deploy_workflow`
   - `test_should_build_and_deploy_backend_frontend_and_batch_job_with_immutable_digests_and_secret_manager`
   - `test_should_avoid_reserved_port_env_var_static_keys_and_script_injection_in_deploy_workflow`
   - `test_should_enforce_allowlist_and_separate_vertex_ai_location_in_deploy_workflow`

3. **Extend `tests/unit/test_rag_config.py` & `tests/unit/test_ai_generator.py`**:
   - `test_should_select_vertex_ai_embedding_provider_and_forward_project_location_when_enabled`
   - `test_should_forward_vertex_ai_project_and_location_when_creating_gemini_ai_generator`

4. **Extend `tests/unit/test_pdf_batch_ingestor.py`**:
   - `test_should_parse_gcs_bucket_cli_arg_and_prefer_cli_over_env_and_local_dir`
   - `test_should_fail_fast_when_cloud_run_job_is_missing_gcs_mongodb_or_ai_credentials`
   - Update `fake_run_batch_once` stub in `test_should_retry_after_transient_error_when_batch_worker_is_polling` for `gcs_bucket`.

5. **Extend `tests/unit/test_api_auth.py` & `tests/integration/test_api.py`**:
   - Update the 2 existing Google-mode login tests (`test_api_auth.py` & `test_api.py`) to pass `allowed_emails=("player@example.com",)` where appropriate.
   - `test_should_load_allowed_emails_and_default_enforce_allowlist_true_in_api_settings`
   - `test_should_reject_invalid_emails_in_allowed_emails_setting`
   - `test_should_fail_fast_when_cloud_run_api_service_is_missing_gcs_bucket`
   - `test_should_deny_non_allowlisted_google_login_without_persisting_user_by_default`
   - `test_should_allow_admin_and_allowlisted_emails_and_fail_closed_when_allowlist_is_empty`
   - `test_should_revoke_existing_jwt_session_when_user_email_is_removed_from_allowlist`
   - `test_should_allow_any_verified_google_email_when_enforce_email_allowlist_is_disabled`
   - `test_should_enforce_allowlist_in_dev_local_when_configured_and_allow_when_empty`
   - `test_should_allow_delete_method_in_cors_preflight_response` (in `tests/integration/test_api.py`)

6. **Extend `tests/unit/test_container_config.py`**:
   - Add `"ALLOWED_EMAILS"` and `"ENFORCE_EMAIL_ALLOWLIST"` to `required_keys` checked in `.env.example`.

---

### Verification Steps (Step 5)
```bash
uv run pytest
uv run ruff check --fix .
uv run ruff format .
uv run ruff check .
uv run ruff format --check .
uv run python scripts/collect_concepts.py
uv run python scripts/collect_concepts.py --check
```
Then proceed to **Step 6 (Stage 1 AI Security & Clean Code PR Review)** per `skills/task-workflow/SKILL.md`.
