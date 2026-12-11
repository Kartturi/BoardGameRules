# Task 17: Grounded PDF Rules Summary Synthesis & Transient 503 Retry

## Objective
Generate a clean, structured **Rules Summary** (`summary_markdown`) for fetched and cached verified PDF rulebooks using their indexed RAG chunks, and retry transient Gemini `5xx` (`500`/`502`/`503`/`504`) errors during generation.

## Requirements
- Add `AiRuleGenerator.generate_grounded_rules(game_title, chunks)` with a backwards-compatible default `NotImplementedError` in `src/boardgamerules/domain/contracts.py`.
- Add `build_grounded_rules_prompt` in `src/boardgamerules/ai/prompts.py` with XML escaping and single-game chunk validation.
- Update `map_fallback_rules_to_domain` in `src/boardgamerules/ai/schemas.py` to accept `source` and `is_grounded=True` so grounded PDFs never trigger `UnknownGameError`.
- Implement `GeminiAiRuleGenerator.generate_grounded_rules` and extend `_is_retryable_api_error` in `src/boardgamerules/ai/generator.py` to retry transient `429` and `500`/`502`/`503`/`504` errors.
- Update `RuleOrchestrator` in `src/boardgamerules/orchestrator/service.py` to synthesize `summary_markdown` during `_resolve_via_internet_fetch` and backfill empty `summary_markdown` on cached verified manuals (`_try_backfill_manual_summary`), failing soft on `AiGenerationError` / `NotImplementedError`.
- Cover grounded rules synthesis, `503` retry, and orchestrator synthesis/backfill with AAA unit tests in `tests/unit/test_ai_generator.py` and `tests/unit/test_rule_orchestrator.py`.
