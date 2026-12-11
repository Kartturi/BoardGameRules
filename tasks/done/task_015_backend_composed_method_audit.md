# Task 15: Backend Composed Method & Stepdown Pattern Audit

## Objective
Audit every production backend module under `src/boardgamerules/` (excluding `tests/`) and refactor functions and service methods that mix abstraction levels so they consistently follow the Composed Method Pattern (Single Level of Abstraction) and the Three-Tier Stepdown Rule from `AGENTS.md`, matching the style of `answer_rulebook_question` in `src/boardgamerules/rag/qa.py`.

## Requirements
- Audit all backend packages in `src/boardgamerules/` (`ai/`, `api/`, `batch/`, `db/`, `domain/`, `fetcher/`, `orchestrator/`, `rag/`, `storage/`, and top-level modules), explicitly excluding `tests/`.
- Apply the **Composed Method Pattern** (Section 1.2 of `AGENTS.md`) to high-level entry points and public service methods so each reads like a concise table of contents (e.g., prepare/retrieve -> execute/persist -> assemble/return), delegating low-level parsing, validation, logging boilerplate, retry/error handling, and object assembly to focused private helpers (`_...`).
- Enforce the **Three-Tier Stepdown Rule** (Section 1.9 of `AGENTS.md`): public DTOs and primary entry points/services at the top, supporting classes/adapters in the middle, and private low-level helpers at the bottom.
- Clean up any non-descriptive local variable/helper names or multi-purpose functions (e.g., no `_and_` in function names, nouns for entities, verbs for actions, lean 1–3 argument signatures where practical).
- Preserve all existing public contracts, behavior, domain exceptions, and structured logging semantics (no secrets/PII in logs).
- Keep `# CONCEPT:` tags plain-English and synchronized with `CONCEPTS.md` (`uv run python scripts/collect_concepts.py --check`), and verify all existing tests and lint/format checks pass (`uv run pytest`, `uv run ruff check .`, `uv run ruff format --check .`).

---

## Technical Implementation Plan (Step 5 Handoff)

### Audit Summary & Scope
- All **46** production modules under `src/boardgamerules/` (excluding `tests/` and `__init__.py`) were audited against `AGENTS.md` Sections 1.1, 1.2, and 1.9.
- **35 modules** are already clean (including all of `db/`, `batch/`, `api/routes/`, `api/schemas.py`, `api/upload.py`, `api/app.py`, `config.py`, `fetcher/pdf_downloader.py`, `fetcher/search_provider.py`, `rag/qa.py`, and `domain/` except `domain/ai.py`) and **must not be touched**.
- **11 modules** below have genuine, high-value Composed Method / Stepdown Rule improvements with **zero breaking changes** to public APIs or existing tests.

### Explicitly Dropped (Devil's Advocate Refinements)
Do **not** make any of the following changes:
- `src/boardgamerules/rag/embeddings.py`: Do **not** change `GeminiEmbeddingProvider.__init__` signature (breaks `rag/config.py` and 3 tests in `tests/unit/test_embeddings.py`).
- `src/boardgamerules/config.py`, `src/boardgamerules/api/app.py`, `src/boardgamerules/batch/ingestor.py`, `src/boardgamerules/fetcher/pdf_downloader.py`, `src/boardgamerules/fetcher/search_provider.py`: Already concise/readable; do not over-fragment.
- `src/boardgamerules/logging_config.py`: Do **not** extract micro-helpers from `configure_logging` and do **not** rename/remove `_NOISY_THIRD_PARTY_LOGGERS` (imported directly by `tests/unit/test_logging_config.py`).
- `src/boardgamerules/orchestrator/service.py`: Do **not** extract `_build_fetched_manual` (single dataclass constructor call).
- `src/boardgamerules/rag/qdrant_engine.py`: Do **not** extract `_build_qdrant_points` (single list comprehension).

---

### Exact File-by-File Refactors

#### 1. `src/boardgamerules/ai/prompts.py`
- **`build_quick_recap_prompt`**: Keep public signature unchanged. Validate/sanitize inputs, then dispatch to:
  - `_build_grounded_quick_recap_prompt(safe_title: str, chunks: Sequence[RuleChunk], max_context_chars: int) -> PromptBundle`
  - `_build_ungrounded_quick_recap_prompt(safe_title: str) -> PromptBundle`
- **`build_rule_answer_prompt`**: Keep public signature unchanged. Validate/sanitize inputs, then dispatch to:
  - `_build_grounded_rule_answer_prompt(safe_title: str, safe_question: str, chunks: Sequence[RuleChunk], max_context_chars: int) -> PromptBundle`
  - `_build_ungrounded_rule_answer_prompt(safe_title: str, safe_question: str) -> PromptBundle`
- **`_format_rulebook_excerpts`**: Extract:
  - `_build_excerpt_tags(chunk: RuleChunk) -> tuple[str, str]` (builds opening/closing `<chunk ...>` XML tags with escaped attributes).
  - `_fit_chunk_text_to_budget(chunk_text: str, tag_overhead: int, remaining_budget: int, is_first_chunk: bool) -> str | None`
- **Critical invariant**: Preserve exact asymmetric first-chunk truncation behavior (`max(100, remaining_budget - tag_overhead - 3)` when `is_first_chunk=True`, vs. returning `None` / breaking when `remaining_budget < tag_overhead + 100` or `available < 100` for subsequent chunks) verified by `test_should_truncate_chunk_text_within_budget_without_breaking_xml_tags`.

#### 2. `src/boardgamerules/ai/generator.py`
- **`GeminiAiRuleGenerator._generate_with_retry`**: Keep retry loop concise by extracting:
  - `_build_generation_config(self, prompt: PromptBundle, schema_cls: type[BaseModel]) -> genai_types.GenerateContentConfig`
  - `async def _wait_for_rate_limit_backoff(self, exc: Exception, operation: str, attempt: int) -> None`
- **Critical invariant**: Keep `except AiGenerationError: raise` before `except Exception`, keep `attempt < self._settings.max_retries` condition, and preserve `attempt + 1` in `logger.warning` structured `extra`.

#### 3. `src/boardgamerules/domain/ai.py`
- **`GeneratedRulebook.to_markdown` & `QuickRecap.to_markdown`**: Deduplicate repeated Markdown heading/list loops by extracting module-level private helpers at the bottom of the file:
  - `_format_numbered_section(heading: str, items: Sequence[str]) -> list[str]`
  - `_format_bullet_section(heading: str, items: Sequence[str]) -> list[str]`
- **Critical invariant**: Output Markdown strings must remain byte-for-byte identical (blank lines, numbering, optional sections omitted when empty).

#### 4. `src/boardgamerules/orchestrator/service.py`
- **`resolve_rules`**: Extract `async def _get_cached_rules(self, game_id: str, *, after_lock: bool = False) -> ResolvedRules | None` to eliminate duplicated cache lookup, hit logging, and `ResolvedRules` assembly before/after the per-game lock.
- **`generate_quick_recap`**: Extract `async def _load_recap_chunks(self, manual: GameManual, top_k: int) -> tuple[RuleChunk, ...]` to handle verified-manual branching and empty-chunks warning logging.
- **`ask_question`**: Extract `async def _try_answer_grounded_question(self, manual: GameManual, question: str, top_k: int) -> RuleAnswer | None` to isolate `RulebookQuestion` construction and `ManualNotFoundError` catch/warning fallback.
- **`_select_overview_chunks`**: Extract `async def _search_overview_chunks_multi_query(self, game_id: str, top_k: int) -> tuple[RuleChunk, ...]` for the parallel `asyncio.gather` targeted queries and deduplication/sorting.
- **Critical invariant**: Keep all public signatures, `# CONCEPT:` comments, warning/info log fields, and cache/lock ordering identical.

#### 5. `src/boardgamerules/rag/embeddings.py`
- **Stepdown**: Move `_RETRY_DELAY_PATTERN` and `_WORD_TOKEN_PATTERN` to the bottom helper section near `_parse_retry_delay_seconds` and `_extract_word_tokens`.
- **`GeminiEmbeddingProvider._embed_batch`**: Extract:
  - `async def _request_batch_embeddings(self, texts: list[str], task_type: str) -> list[tuple[float, ...]]`
  - `async def _wait_for_rate_limit_backoff(self, exc: Exception, attempt: int) -> None`
- **Critical invariant**: Do **not** alter `GeminiEmbeddingProvider.__init__` signature or validation.

#### 6. `src/boardgamerules/rag/chunker.py`
- **Stepdown**: Move `_PARAGRAPH_SPLIT_PATTERN`, `_NUMBERED_HEADING_PATTERN`, and `_ALL_CAPS_HEADING_PATTERN` to the bottom helper section below public `ChunkingConfig` and `chunk_rulebook_pages`.

#### 7. `src/boardgamerules/rag/pdf_extractor.py`
- **Stepdown**: Place `PdfPageText`, `PdfTextExtractor`, and `PyMuPdfTextExtractor` at the top, followed by `render_pdf_cover_thumbnail_data_url`, then private helpers at the bottom.
- **`render_pdf_cover_thumbnail_data_url`**: Extract `_render_first_page_jpeg(pdf_bytes: bytes, max_width: int, jpeg_quality: int) -> bytes | None`.
- **Critical invariant**: Keep the `try/except Exception` boundary around `pymupdf.open`, `get_pixmap`, and `tobytes` returning `None` with `logger.debug` on failure (verified by `tests/unit/test_pdf_extractor.py`).

#### 8. `src/boardgamerules/rag/qdrant_engine.py`
- **`QdrantRagEngine.list_game_chunks`**: Extract `async def _scroll_all_game_chunks(self, game_id: str) -> list[RuleChunk]` to isolate the `while True:` pagination scroll loop and payload decoding.
- **Critical invariant**: Call `_scroll_all_game_chunks` inside the existing `try/except Exception` block so Qdrant errors still translate to `StorageOperationError`.

#### 9. `src/boardgamerules/fetcher/url_safety.py`
- **`validate_safe_public_url`**: Extract `async def _resolve_target_ips(hostname: str, port: int, resolve_host: HostResolver | None) -> tuple[IpAddress, ...]` so `validate_safe_public_url` stays at a single level of abstraction.

#### 10. `src/boardgamerules/api/auth.py`
- **Stepdown**: Move `AuthService._build_dev_local_identity` below `is_admin` alongside the other private methods (`_upsert_user`, `_update_user_if_changed`, `_create_user_profile`, `_issue_session`).

#### 11. `src/boardgamerules/logging_config.py`
- **Stepdown**: Move `configure_logging` directly below `LoggingSettings` and above `ConsoleLogFormatter` / `GcpJsonLogFormatter`. Keep `_NOISY_THIRD_PARTY_LOGGERS` intact.

---

### Verification & Post-Refactor Steps
1. Regenerate `CONCEPTS.md` so all `# CONCEPT:` line-number links stay accurate after code moves:
   ```bash
   uv run python scripts/collect_concepts.py
   uv run python scripts/collect_concepts.py --check
   ```
2. Run full quality gates (zero changes to `tests/` required; all existing 224+ backend tests must pass unchanged):
   ```bash
   uv run pytest
   uv run ruff check .
   uv run ruff format --check .
   ```
3. Proceed to **Step 6 (Initial AI PR Review)** in `skills/task-workflow/SKILL.md`.

