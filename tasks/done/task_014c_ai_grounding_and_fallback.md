# Task 14c: AI Anti-Hallucination, Multi-Query Recap & Unofficial Q&A Fallback

## Objective
Prevent AI fallback and Quick Recap hallucinations by adding a known-game gate (`UnknownGameError`), feeding fuller ordered rulebook context into Quick Recap, hardening XML prompt-injection boundaries, and adding a helpful unofficial AI fallback when a Q&A question is not covered in the official PDF.

## Requirements
- Add `UnknownGameError(BoardGameRulesError)` in `domain/exceptions.py` mapped to HTTP `404` in `api/errors.py`.
- Add `is_known_game: bool` gating to `FallbackRulesSchema` and `QuickRecapSchema` (enforced only on ungrounded paths so niche uploaded PDFs never false-404, while random words/unknown titles raise `UnknownGameError` and are never persisted).
- Enforce `effective_is_grounded = bool(cited_ids)` in `map_quick_recap_to_domain` and keep `QuickRecapSchema` plain text.
- Upgrade `RuleOrchestrator.generate_quick_recap` with `_select_overview_chunks`: load all ordered chunks via `list_game_chunks` when within budget (`<= 32,000` chars), or run 3 concurrent `asyncio.gather` targeted queries naturally sorted by page/chunk order for long PDFs.
- Harden all prompt builders in `ai/prompts.py` against prompt injection (explicit untrusted-data XML directives and no un-delimited `{safe_title}` echoes).
- Upgrade `build_rule_answer_prompt`, `rag/qa.py`, and `RuleQaPanel.tsx` for natural Markdown Q&A answers and an unofficial AI fallback (tagged `source=AI_GENERATED`) when a question is not explicitly covered in the official rulebook excerpts.
- Update `CONCEPTS.md` and cover all new behavior with backend and frontend unit/integration tests.
