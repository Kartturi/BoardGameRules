# Task 16: 1jour-1jeu.com Primary Rulebook Search Provider

## Objective
Replace fragile Gemini Search grounding as the primary Tier-2 rulebook discovery mechanism with a fast, deterministic `OneJourOneJeuUrlFinder` adapter querying `https://en.1jour-1jeu.com/rules/search`, and wire the full FastAPI composition root to use it as the main rulebook source (with optional Gemini Search fallback).

## Requirements
- Implement `OneJourOneJeuUrlFinder(RulebookUrlFinder)` in `src/boardgamerules/fetcher/` using `httpx.AsyncClient` to query `https://en.1jour-1jeu.com/rules/search?q=<game_title>`.
- Parse HTML search results safely with Python's stdlib `html.parser` (extracting `https://cdn.1j1ju.com/.../*.pdf` links and titles), rejecting non-HTTPS or unexpected hosts, and ranking candidates by title closeness and English preference (`-rulebook.pdf` over `-regle.pdf` and expansions).
- Implement `CompositeRulebookUrlFinder(RulebookUrlFinder)` so `OneJourOneJeuUrlFinder` runs first and falls back to `GeminiRulebookUrlFinder` when no valid PDF is found or when `1jour-1jeu.com` fails transiently.
- Wire `src/boardgamerules/api/app.py` (`_build_rulebook_fetcher`) so the API always uses `OneJourOneJeuUrlFinder` as the primary Tier-2 fetcher (and chains `GeminiRulebookUrlFinder` when Gemini credentials/Vertex AI are configured).
- Cover HTML parsing, title/language ranking, SSRF/host filtering, fallback chaining, and API wiring with fast offline AAA unit tests (`httpx.MockTransport`), and keep `CONCEPTS.md`, `ruff`, and `pytest` passing.

---

## Technical Implementation Plan (Step 5 Handoff)

### Architectural Decisions & Guardrails (Incorporating Devil's Advocate Review)
1. **Default Search Mode (`ENABLE_GEMINI_SEARCH_FALLBACK=false`)**:
   - The entire API uses `OneJourOneJeuUrlFinder` (`https://en.1jour-1jeu.com/rules/search`) as the **only** Tier-2 rulebook discovery provider by default (fast, deterministic, zero Gemini Search tokens/cost, works out-of-the-box even in `dev_local` without `GEMINI_API_KEY`).
   - Add an explicit opt-in flag `enable_gemini_search_fallback: bool = False` on `FetcherSettings` so Gemini Search grounding can be enabled deliberately via `ENABLE_GEMINI_SEARCH_FALLBACK=true` without coupling it blindly to having a Gemini key for Q&A/embeddings.
2. **Lazy Fallback *After* Download/Extraction + Cache-Poisoning Prevention**:
   - Instead of chaining raw URL strings in a separate `CompositeRulebookUrlFinder` (which would fail to fall back when a CDN link is dead/corrupt and could poison MongoDB's Tier-3 cache on transient outages), extend `InternetRulebookFetcher.__init__` with an optional keyword parameter `fallback_url_finders: Sequence[RulebookUrlFinder] = ()` (stored as `tuple(fallback_url_finders)` — 100% backwards-compatible with existing tests and `assert isinstance(fetcher, InternetRulebookFetcher)` in `tests/unit/test_api_auth.py`).
   - In `InternetRulebookFetcher.fetch_rulebook(game_title)`:
     - Iterates lazily across `(self._url_finder, *self._fallback_url_finders)`.
     - For each finder: calls `find_pdf_urls(cleaned_title)` (catching `ExternalRuleFetchError` -> records `last_external_error`, logs `WARNING` with `extra={"finder": type(finder).__name__, "error_type": type(exc).__name__}`, and continues to the next finder).
     - Attempts download + `PyMuPdfTextExtractor.extract_pages` on up to `max_candidates` URLs from that finder; returns `FetchedRulebook` immediately on the first valid PDF (never calls fallback finders on the happy path).
     - If all finders are exhausted with no valid PDF:
       - If `last_external_error is not None`, **re-raise `last_external_error`** (prevents `RuleOrchestrator` from permanently caching an AI fallback manual during a transient `1jour-1jeu.com` outage!).
       - Otherwise raise `RulebookNotFoundError(cleaned_title)`.
3. **SSRF, Query-Injection & Decompression-Bomb Hardening (`OneJourOneJeuUrlFinder`)**:
   - Inject shared `http_client: httpx.AsyncClient` and optional `resolve_host: HostResolver | None = None` (matching `PdfDownloader`).
   - Validate `OneJourSearchConfig` strictly in `__post_init__` (HTTPS `base_url` with no credentials/query/fragment, non-empty normalized lowercase `allowed_pdf_hosts`, non-bool `timeout_seconds > 0`, non-bool `max_html_bytes >= 1024`, non-blank `user_agent`).
   - Validate the target search URL via `await validate_safe_public_url(search_url, resolve_host=self._resolve_host)` before sending the HTTP request.
   - Pass `params={"q": cleaned_title}` to `httpx` (never f-string interpolate into the URL!).
   - Mirror `PdfDownloader` streaming safety: `async with self._http_client.stream("GET", search_url, params={"q": cleaned_title}, headers=..., follow_redirects=False, timeout=...)`, pre-check `Content-Length`, bound post-decompression bytes inside `response.aiter_bytes()` against `max_html_bytes`, reject any non-200 status (including 3xx) with `ExternalRuleFetchError`, and decode via `response.charset_encoding or "utf-8"` with `errors="replace"`.
4. **Hardened Title Normalization, Language Filtering & Ranking**:
   - Parse `<a href="...">` inside `<h3>` elements via stdlib `html.parser.HTMLParser` (supporting nested inline tags inside `<a>` and `<h3>`, preferring `title` attribute or inner text).
   - Filter candidate URLs to `https://` whose lowercase hostname is in `allowed_pdf_hosts` and `urlsplit(url).path.lower().endswith(".pdf")` (handles `.PDF` and query params like `?v=2`).
   - Fold accents via `unicodedata.normalize("NFKD", text)` stripping combining marks (`Mn`) so `Orléans`, `Café`, `Märklin`, `Pokémon` match ASCII queries cleanly.
   - Strip apostrophes (`'` and `’`) before splitting (`King's Dilemma` == `Kings Dilemma`), and normalize `&` -> `and` (`Dungeons & Dragons` == `Dungeons and Dragons`).
   - Normalize the user's `game_title` into `query_tokens` (strip leading article `the`/`a`/`an` only when `len(tokens) > 1`; **never** strip document words from the user's query; guard `if not query_tokens: return ()`).
   - Reject non-English candidates using normalized title tokens and URL filename segments (`regle`, `regles`, `reglement`, `livret`, `manuel`, `francais`, `aide de jeu`, `notice`, `anleitung`, `reglamento`, `regolamento`, `-fr`, `_fr`, `(fr)`, `-de`, `-es`, `-it`, `-vf`).
   - Reject supplementary/non-base items (`goodie`, `promo`, `automa`, `solo`, `appendix`, `faq`, `errata`, `plateau`) unless the user's `query_tokens` contain that term.
   - Peel trailing document and edition qualifiers **iteratively** from candidate titles only until stable:
     - Document phrases: `rulebook and almanac`, `living rules reference`, `rules of play`, `rules reference`, `learn to play`, `official rules`, `complete rules`, `game rules`, `rule book`, `base game`, `rulebook`, `rules`, `rule`, `manual`, `almanac`, `english`, `en`.
     - Edition/year qualifiers: `1st`–`9th edition`, `first`–`fifth edition`, `edition 1`–`9`, `edition ii`/`iii`/`iv`, `revised edition`, `revised`, trailing 4-digit years (`19xx`/`20xx`).
   - Strip leading `the`/`a`/`an` (when `len > 1`) from candidate base tokens and require **exact normalized token match** (`candidate_base_tokens == query_tokens`), blocking fuzzy/expansion wrong-game hits (`Rummy` -> `Yummy Yummy` / `Mystery Rummy`, `Chess` -> `Taco Cat Goat Cheese Pizza`, `Catan` -> `Catan: Seafarers`, `Root` -> `Hoot Owl Hoot`).
   - Rank matching candidates so primary rulebooks (`rulebook`, `rule book`, `rules`, `rule`, `learn to play`, `manual`, `-rulebook.pdf`, `-rule.pdf`, `-rules.pdf`) score higher than references (`living rules reference`, `rules reference`, `-reference.pdf`), breaking ties by original search order and deduplicating URLs.

---

### Exact File-by-File Changes

#### 1. Create `src/boardgamerules/fetcher/onejour_provider.py`
Follow Three-Tier Stepdown Rule (`AGENTS.md` §1.9) and Composed Method Pattern (§1.2):
- **Top tier**:
  - `OneJourSearchConfig` (`@dataclass(frozen=True)` with `__post_init__` validation)
  - `# CONCEPT: [Design Pattern] Strategy Pattern (Pluggable Rulebook URL Finders)` (plain-English explanation)
  - `OneJourOneJeuUrlFinder(RulebookUrlFinder)`:
    - `__init__(self, http_client: httpx.AsyncClient, *, config: OneJourSearchConfig | None = None, resolve_host: HostResolver | None = None)`
    - `async def find_pdf_urls(self, game_title: str) -> tuple[str, ...]` (concise Composed Method: validate -> fetch HTML -> extract candidates -> rank & log safe metadata -> return)
    - Private methods: `_fetch_search_html(self, game_title: str) -> str`, `_read_bounded_html(self, response: httpx.Response) -> str`
- **Middle/Bottom tier (private)**:
  - `@dataclass(frozen=True) class _OneJourPdfCandidate` (`title: str`, `url: str`)
  - `class _RulebookSearchHtmlParser(HTMLParser)`
  - Private pure helpers:
    - `_extract_h3_pdf_candidates(html: str, allowed_hosts: tuple[str, ...]) -> tuple[_OneJourPdfCandidate, ...]`
    - `_is_allowed_pdf_url(url: str, allowed_hosts: tuple[str, ...]) -> bool`
    - `_rank_matching_candidates(game_title: str, candidates: Sequence[_OneJourPdfCandidate]) -> tuple[str, ...]`
    - `_normalize_query_tokens(text: str) -> tuple[str, ...]`
    - `_normalize_candidate_base_tokens(title: str) -> tuple[str, ...]`
    - `_tokenize_normalized(text: str) -> tuple[str, ...]`
    - `_is_non_english_candidate(title: str, url: str) -> bool`
    - `_contains_unrequested_supplement(candidate_tokens: tuple[str, ...], query_tokens: tuple[str, ...]) -> bool`
    - `_score_matched_candidate(title: str, url: str) -> int`
    - `_check_html_content_length(raw_length: str | None, max_bytes: int) -> None`
- **Logging (`AGENTS.md` §1.8)**: Log `DEBUG` with safe metadata (`candidate_count`, `matched_count`); never log raw queries or HTML bodies.

#### 2. Update `src/boardgamerules/fetcher/rulebook_fetcher.py`
- Update `InternetRulebookFetcher.__init__` to accept optional `fallback_url_finders: Sequence[RulebookUrlFinder] = ()` (stored as `self._url_finders: tuple[RulebookUrlFinder, ...] = (url_finder, *fallback_url_finders)`).
- Add `# CONCEPT: [Design Pattern] Chain of Responsibility (Lazy Rulebook Discovery Fallback)` above `InternetRulebookFetcher`.
- Keep `fetch_rulebook(self, game_title: str) -> FetchedRulebook` clean via Composed Method helpers:
  - `_try_fetch_from_finder(self, finder: RulebookUrlFinder, game_title: str) -> FetchedRulebook | None`
  - `_try_download_valid_pdf(self, candidate_url: str) -> DownloadedPdf | None`
- Preserve exact error semantics: catch `ExternalRuleFetchError` per finder, log `WARNING` with `extra={"finder": type(finder).__name__, "error_type": type(exc).__name__}`, continue to remaining finders, and re-raise `last_external_error` if no finder produced a valid PDF; otherwise raise `RulebookNotFoundError(cleaned_title)`.

#### 3. Update `src/boardgamerules/fetcher/config.py`
- Add `enable_gemini_search_fallback: bool = False` to `FetcherSettings`.

#### 4. Update `src/boardgamerules/fetcher/__init__.py`
- Export `OneJourOneJeuUrlFinder` and `OneJourSearchConfig` in `__all__`.

#### 5. Update `src/boardgamerules/api/app.py`
- Update `_build_rulebook_fetcher(api_settings, fetcher_settings, http_client) -> RulebookFetcher` (keep signature unchanged for `tests/unit/test_api_auth.py`):
  - Always create `OneJourOneJeuUrlFinder(http_client=http_client, config=OneJourSearchConfig(timeout_seconds=fetcher_settings.http_timeout_seconds, user_agent=fetcher_settings.user_agent))`.
  - Call helper `_build_fallback_url_finders(fetcher_settings)` which returns `(GeminiRulebookUrlFinder(...),)` **only** when `fetcher_settings.enable_gemini_search_fallback` is `True` and (`fetcher_settings.use_vertexai` or `fetcher_settings.gemini_api_key`).
  - Always return `InternetRulebookFetcher(url_finder=onejour_finder, fallback_url_finders=fallback_finders, downloader=downloader, pdf_extractor=PyMuPdfTextExtractor(), config=RulebookFetcherConfig(max_candidates=fetcher_settings.max_candidates))`.
- Remove dead `_UnconfiguredRulebookFetcher` class and unused imports (`ExternalRuleFetchError`, `FetchedRulebook`).
- Update stale warning message in `_build_ai_generator` (lines 293–297) to say `"GEMINI_API_KEY and GOOGLE_GENAI_USE_VERTEXAI are unset; AI rule generation, quick recaps, and Q&A will return 502 until configured"`.

#### 6. Update `.env.example`
- Document `ENABLE_GEMINI_SEARCH_FALLBACK="false"` in section 1 (explaining that `en.1jour-1jeu.com` is used as the primary Tier-2 rulebook PDF source by default, and setting this to `"true"` enables Gemini Google Search grounding as a secondary fallback).

#### 7. Unit Tests (Test-First, AAA Pattern, `test_should_<expected>_when_<condition>`)
Create **`tests/unit/test_onejour_url_finder.py`**:
1. `test_should_extract_and_rank_exact_english_rulebook_ahead_of_expansions_and_french_pdfs` (realistic HTML fixtures for Catan, 7 Wonders with `-rule.pdf`, Pandemic, and Azul; verifies exact match beats expansions and French `-regle.pdf`).
2. `test_should_match_accented_apostrophe_ampersand_and_edition_titles_and_prefer_rulebook_over_reference` (covers `Orléans`, `King's Dilemma` vs `Kings Dilemma`, `Dungeons & Dragons` vs `Dungeons and Dragons`, and `Twilight Imperium` matching `Twilight Imperium: Fourth Edition Learn To Play` ahead of `Living Rules Reference`).
3. `test_should_return_empty_tuple_when_search_only_returns_fuzzy_non_english_or_supplement_hits` (covers `Rummy` -> `Yummy Yummy` / `Mystery Rummy`, `Chess` -> `Taco Cat Goat Cheese Pizza` / `Règle`, `Root` -> `Hoot Owl Hoot`, `Wingspan` -> `Wingspan Automa`).
4. `test_should_filter_non_https_disallowed_hosts_and_accept_uppercase_pdf_with_query_string` (rejects `http://`, `javascript:`, `https://evil.example/catan.pdf`; accepts `https://cdn.1j1ju.com/medias/ab/cd/catan.PDF?v=2`).
5. `test_should_raise_external_rule_fetch_error_when_onejour_returns_error_redirect_or_oversized_html` (covers HTTP 503, 302 redirect, oversized streamed HTML, and SSRF loopback `base_url`).
6. `test_should_encode_special_characters_in_search_query_params_safely` (verifies `"Dungeons & Dragons"` is passed via query param encoding rather than broken string interpolation).

Update **`tests/unit/test_rulebook_fetcher.py`**:
7. `test_should_lazily_fallback_to_secondary_finder_when_primary_misses_or_download_fails` (verifies: primary hit skips secondary; primary 404/corrupt download falls back to secondary; primary `ExternalRuleFetchError` + secondary `()` re-raises `ExternalRuleFetchError` instead of `RulebookNotFoundError` to prevent cache poisoning).

Update **`tests/unit/test_api_auth.py`**:
8. `test_should_wire_onejour_as_primary_finder_without_gemini_key_and_enable_fallback_when_configured` (verifies `_build_rulebook_fetcher` returns `InternetRulebookFetcher` with `OneJourOneJeuUrlFinder` even with no `GEMINI_API_KEY`, does not attach Gemini when `enable_gemini_search_fallback=False`, and attaches `GeminiRulebookUrlFinder` as fallback when `enable_gemini_search_fallback=True`).

---

### Verification Steps (Step 5)
1. Regenerate and verify `CONCEPTS.md`:
   ```bash
   uv run python scripts/collect_concepts.py
   uv run python scripts/collect_concepts.py --check
   ```
2. Run all tests, linter, and formatter checks:
   ```bash
   uv run pytest
   uv run ruff check --fix .
   uv run ruff format .
   uv run ruff check .
   uv run ruff format --check .
   ```
3. Proceed to **Step 6 (Stage 1 AI Security & Clean Code PR Review)** in `skills/task-workflow/SKILL.md`.

