"""Central rule orchestrator coordinating the 3-tier rule resolution pipeline and user history."""

from __future__ import annotations

import asyncio
import logging
import math
import re
import uuid
import weakref
from dataclasses import replace

from boardgamerules.domain.ai import QuickRecap
from boardgamerules.domain.contracts import (
    AiRuleGenerator,
    GameManualRepository,
    RagEngine,
    RulebookFetcher,
    UserHistoryRepository,
)
from boardgamerules.domain.enums import ManualSource, ManualStatus
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    DomainValidationError,
    ExternalRuleFetchError,
    HistoryEntryNotFoundError,
    ManualNotFoundError,
    RagIngestionError,
    RulebookNotFoundError,
)
from boardgamerules.domain.manual import GameManual
from boardgamerules.domain.rag import RuleAnswer, RuleChunk
from boardgamerules.domain.user import SavedUserEntry
from boardgamerules.domain.validators import normalize_game_id, require_non_blank
from boardgamerules.orchestrator.models import (
    OrchestratorDependencies,
    ResolvedRules,
    SaveUserEntryRequest,
)
from boardgamerules.rag.ingestion import PdfIngestionOptions, ingest_pdf_rulebook
from boardgamerules.rag.pdf_extractor import render_pdf_cover_thumbnail_data_url
from boardgamerules.rag.qa import RulebookQuestion, answer_rulebook_question

logger = logging.getLogger(__name__)


# CONCEPT: [Design Pattern] Facade & Chain of Responsibility (3-Tier Rule Resolution)
# RuleOrchestrator acts as a simplified entry-point (Facade) hiding multi-database, vector store,
# web search, and LLM complexity. It coordinates a Chain of Responsibility across three tiers:
# Tier 1 checks local cache (MongoDB/Qdrant); if missing, Tier 2 attempts online search and
# PDF ingestion; if unavailable, Tier 3 falls back to AI-generated rules in a fixed format.
class RuleOrchestrator:
    def __init__(self, dependencies: OrchestratorDependencies) -> None:
        self._manual_repo: GameManualRepository = dependencies.manual_repo
        self._history_repo: UserHistoryRepository = dependencies.history_repo
        self._rag_engine: RagEngine = dependencies.rag_engine
        self._rulebook_fetcher: RulebookFetcher = dependencies.rulebook_fetcher
        self._ai_generator: AiRuleGenerator = dependencies.ai_generator
        self._ingestion_options = PdfIngestionOptions(
            pdf_extractor=dependencies.pdf_extractor,
            chunking_config=dependencies.chunking_config,
        )
        self._resolution_locks: weakref.WeakValueDictionary[str, asyncio.Lock] = (
            weakref.WeakValueDictionary()
        )

    # CONCEPT: [System Design] Single-Flight Per-Key Concurrency Lock
    # When multiple concurrent requests demand the same uncached game rulebook simultaneously,
    # acquiring a per-game lock with double-checked caching ensures the system fetches, chunks,
    # and indexes the document only once instead of causing duplicate API calls or race conditions.
    async def resolve_rules(self, game_title: str) -> ResolvedRules:
        require_non_blank(game_title, "game_title")
        clean_title = game_title.strip()
        game_id = normalize_game_id(clean_title)

        cached = await self._get_cached_rules(game_id)
        if cached is not None:
            return cached

        async with self._get_resolution_lock(game_id):
            cached_after_lock = await self._get_cached_rules(game_id, after_lock=True)
            if cached_after_lock is not None:
                return cached_after_lock
            return await self._fetch_or_fallback_rules(game_id=game_id, game_title=clean_title)

    async def get_cached_manual(self, game_id: str) -> GameManual:
        canonical_id = normalize_game_id(game_id)
        manual = await self._manual_repo.get_active_manual(canonical_id)
        if manual is None:
            raise ManualNotFoundError(canonical_id)
        if not manual.is_verified or manual.summary_markdown.strip():
            return manual

        async with self._get_resolution_lock(canonical_id):
            latest = await self._manual_repo.get_active_manual(canonical_id)
            if latest is None:
                raise ManualNotFoundError(canonical_id)
            if not latest.is_verified or latest.summary_markdown.strip():
                return latest
            return await self._try_backfill_manual_summary(latest)

    async def generate_quick_recap(self, game_title: str, top_k: int = 8) -> QuickRecap:
        _validate_top_k(top_k)
        resolved = await self.resolve_rules(game_title)
        chunks = await self._load_recap_chunks(resolved.manual, top_k)
        return await self._ai_generator.generate_quick_recap(
            game_title=resolved.manual.game_title,
            chunks=chunks,
        )

    async def ask_question(
        self,
        game_title: str,
        question: str,
        top_k: int = 5,
    ) -> RuleAnswer:
        require_non_blank(question, "question")
        _validate_top_k(top_k)
        resolved = await self.resolve_rules(game_title)

        if resolved.manual.is_verified:
            grounded_answer = await self._try_answer_grounded_question(
                resolved.manual, question, top_k
            )
            if grounded_answer is not None:
                return grounded_answer

        return await self._answer_ungrounded_question(resolved.manual, question)

    async def save_user_entry(self, request: SaveUserEntryRequest) -> SavedUserEntry:
        entry = SavedUserEntry(
            entry_id=f"entry-{uuid.uuid4().hex[:12]}",
            user_id=request.user_id.strip(),
            game_id=normalize_game_id(request.game_title),
            game_title=request.game_title.strip(),
            entry_type=request.entry_type,
            prompt_or_heading=request.prompt_or_heading.strip(),
            content_markdown=request.content_markdown.strip(),
            source=request.source,
        )
        await self._history_repo.save_history_entry(entry)
        logger.info(
            "Saved user history entry",
            extra={
                "game_id": entry.game_id,
                "entry_type": entry.entry_type.value,
                "source": entry.source.value,
            },
        )
        return entry

    async def list_user_history(self, user_id: str) -> tuple[SavedUserEntry, ...]:
        require_non_blank(user_id, "user_id")
        return await self._history_repo.list_user_history(user_id.strip())

    async def delete_user_entry(self, user_id: str, entry_id: str) -> None:
        require_non_blank(user_id, "user_id")
        require_non_blank(entry_id, "entry_id")
        clean_entry_id = entry_id.strip()
        deleted = await self._history_repo.delete_history_entry(user_id.strip(), clean_entry_id)
        if not deleted:
            raise HistoryEntryNotFoundError(clean_entry_id)
        logger.info("Deleted user history entry", extra={"entry_id": clean_entry_id})

    async def _get_cached_rules(
        self,
        game_id: str,
        *,
        after_lock: bool = False,
    ) -> ResolvedRules | None:
        existing = await self._manual_repo.get_active_manual(game_id)
        if existing is None:
            return None

        if existing.is_verified and not existing.summary_markdown.strip():
            existing = await self._try_backfill_manual_summary(existing)

        message = (
            "Resolved game rules from cache after lock acquisition"
            if after_lock
            else "Resolved game rules from cache"
        )
        logger.info(
            message,
            extra={"game_id": game_id, "source": existing.source.value, "from_cache": True},
        )
        return ResolvedRules(manual=existing, from_cache=True)

    async def _load_recap_chunks(
        self,
        manual: GameManual,
        top_k: int,
    ) -> tuple[RuleChunk, ...]:
        if not manual.is_verified:
            return ()

        chunks = await self._select_overview_chunks(game_id=manual.game_id, top_k=top_k)
        if not chunks:
            logger.warning(
                "Verified manual has no indexed chunks in Qdrant; "
                "generating ungrounded quick recap",
                extra={"game_id": manual.game_id, "source": manual.source.value},
            )
        return chunks

    async def _try_answer_grounded_question(
        self,
        manual: GameManual,
        question: str,
        top_k: int,
    ) -> RuleAnswer | None:
        try:
            return await answer_rulebook_question(
                rag_engine=self._rag_engine,
                ai_generator=self._ai_generator,
                query=RulebookQuestion(
                    game_id=manual.game_id,
                    game_title=manual.game_title,
                    question=question,
                    top_k=top_k,
                    source=manual.source,
                ),
            )
        except ManualNotFoundError:
            logger.warning(
                "Verified manual has no indexed chunks in Qdrant; "
                "falling back to ungrounded AI answer",
                extra={"game_id": manual.game_id, "question_length": len(question)},
            )
            return None

    def _get_resolution_lock(self, game_id: str) -> asyncio.Lock:
        lock = self._resolution_locks.get(game_id)
        if lock is None:
            lock = asyncio.Lock()
            self._resolution_locks[game_id] = lock
        return lock

    async def _fetch_or_fallback_rules(
        self,
        game_id: str,
        game_title: str,
    ) -> ResolvedRules:
        try:
            return await self._resolve_via_internet_fetch(game_id, game_title)
        except (RulebookNotFoundError, ExternalRuleFetchError, RagIngestionError) as exc:
            should_cache = isinstance(exc, RulebookNotFoundError)
            logger.warning(
                "Tier-2 rulebook fetch or ingestion failed; falling back to AI generation",
                extra={
                    "game_id": game_id,
                    "error_type": type(exc).__name__,
                    "will_cache_fallback": should_cache,
                },
            )
            return await self._resolve_via_ai_fallback(
                game_id=game_id,
                game_title=game_title,
                persist=should_cache,
            )

    async def _resolve_via_internet_fetch(
        self,
        game_id: str,
        game_title: str,
    ) -> ResolvedRules:
        fetched = await self._rulebook_fetcher.fetch_rulebook(game_title)
        chunks = await ingest_pdf_rulebook(
            game_id=game_id,
            pdf_bytes=fetched.pdf_bytes,
            rag_engine=self._rag_engine,
            options=self._ingestion_options,
        )
        cover_image_data_url = render_pdf_cover_thumbnail_data_url(fetched.pdf_bytes)
        clean_fetched_title = fetched.game_title.strip()
        summary_markdown = await self._try_summarize_ingested_rules(clean_fetched_title, chunks)
        manual = GameManual(
            manual_id=f"manual-{game_id}-{uuid.uuid4().hex[:8]}",
            game_id=game_id,
            game_title=clean_fetched_title,
            source=ManualSource.INTERNET_API,
            edition=fetched.edition,
            status=ManualStatus.READY,
            source_url_or_path=fetched.source_url,
            bgg_id=fetched.bgg_id,
            product_code=fetched.product_code,
            content_sha256=fetched.content_sha256,
            cover_image_data_url=cover_image_data_url,
            summary_markdown=summary_markdown,
        )
        await self._manual_repo.save_manual(manual)
        logger.info(
            "Resolved game rules via internet fetch and ingested into RAG",
            extra={
                "game_id": game_id,
                "source": manual.source.value,
                "chunk_count": len(chunks),
                "from_cache": False,
            },
        )
        return ResolvedRules(manual=manual, from_cache=False)

    async def _try_backfill_manual_summary(self, manual: GameManual) -> GameManual:
        chunks = await self._select_overview_chunks(game_id=manual.game_id, top_k=8)
        if not chunks:
            return manual
        summary_markdown = await self._try_summarize_ingested_rules(manual.game_title, chunks)
        if not summary_markdown:
            return manual
        updated = replace(manual, summary_markdown=summary_markdown)
        await self._manual_repo.save_manual(updated)
        return updated

    async def _try_summarize_ingested_rules(
        self,
        game_title: str,
        chunks: tuple[RuleChunk, ...],
    ) -> str:
        if not chunks:
            return ""
        try:
            summarized = await self._ai_generator.generate_grounded_rules(game_title, chunks)
            return summarized.to_markdown()
        except NotImplementedError:
            return ""
        except AiGenerationError as exc:
            logger.warning(
                "Skipping grounded rules summary synthesis for ingested PDF",
                extra={"error_type": type(exc).__name__, "chunk_count": len(chunks)},
            )
            return ""

    async def _resolve_via_ai_fallback(
        self,
        game_id: str,
        game_title: str,
        persist: bool,
    ) -> ResolvedRules:
        fallback = await self._ai_generator.generate_fallback_rules(game_title)
        manual = GameManual(
            manual_id=f"manual-{game_id}-{uuid.uuid4().hex[:8]}",
            game_id=game_id,
            game_title=game_title,
            source=ManualSource.AI_GENERATED,
            status=ManualStatus.READY,
            summary_markdown=fallback.to_markdown(),
        )
        if persist:
            await self._manual_repo.save_manual(manual)

        logger.info(
            "Resolved game rules via AI fallback",
            extra={
                "game_id": game_id,
                "source": manual.source.value,
                "persisted": persist,
                "from_cache": False,
            },
        )
        return ResolvedRules(manual=manual, from_cache=False)

    async def _answer_ungrounded_question(
        self,
        manual: GameManual,
        question: str,
    ) -> RuleAnswer:
        generated = await self._ai_generator.answer_question(
            game_title=manual.game_title,
            question=question,
            chunks=(),
        )
        return RuleAnswer(
            game_id=manual.game_id,
            question=question,
            answer_markdown=generated.answer_text,
            citations=(),
            source=ManualSource.AI_GENERATED,
            found_in_rules=False,
        )

    # CONCEPT: [AI Engineering] Full-Document vs. Multi-Query Context Selection
    # A single short vector search often misses setup or scoring sections in a multi-page
    # rulebook, which tempts the model to fill gaps from memory. When the whole rulebook fits
    # inside our prompt budget we feed every page in order; for very long rulebooks we run
    # several focused searches in parallel and sort the combined excerpts back into page order.
    async def _select_overview_chunks(
        self,
        game_id: str,
        top_k: int,
    ) -> tuple[RuleChunk, ...]:
        all_chunks = await self._rag_engine.list_game_chunks(game_id)
        if not all_chunks:
            return ()

        total_chars = sum(len(chunk.text) for chunk in all_chunks)
        if total_chars <= _OVERVIEW_FULL_CONTEXT_CHARS:
            return _sort_chunks_by_page_order(all_chunks)

        return await self._search_overview_chunks_multi_query(game_id, top_k)

    async def _search_overview_chunks_multi_query(
        self,
        game_id: str,
        top_k: int,
    ) -> tuple[RuleChunk, ...]:
        per_query_k = max(3, math.ceil(top_k / 2))
        query_results = await asyncio.gather(
            *(
                self._rag_engine.search_chunks(game_id=game_id, query=query, top_k=per_query_k)
                for query in _OVERVIEW_RETRIEVAL_QUERIES
            )
        )
        deduped: dict[str, RuleChunk] = {}
        for batch in query_results:
            for chunk in batch:
                deduped.setdefault(chunk.chunk_id, chunk)
        return _sort_chunks_by_page_order(tuple(deduped.values()))


_MAX_TOP_K = 50
_OVERVIEW_FULL_CONTEXT_CHARS = 32_000
_OVERVIEW_RETRIEVAL_QUERIES = (
    "game objective components initial setup",
    "turn structure phases player actions movement",
    "scoring end of game winning conditions special rules",
)
_DIGIT_GROUP_PATTERN = re.compile(r"(\d+)")


def _validate_top_k(top_k: int) -> None:
    if isinstance(top_k, bool) or not isinstance(top_k, int) or top_k < 1 or top_k > _MAX_TOP_K:
        raise DomainValidationError(f"top_k must be an integer between 1 and {_MAX_TOP_K}.")


def _natural_chunk_sort_key(chunk_id: str) -> tuple[tuple[int, int | str], ...]:
    parts = _DIGIT_GROUP_PATTERN.split(chunk_id)
    return tuple((0, int(part)) if part.isdigit() else (1, part) for part in parts if part)


def _sort_chunks_by_page_order(chunks: tuple[RuleChunk, ...]) -> tuple[RuleChunk, ...]:
    return tuple(
        sorted(
            chunks,
            key=lambda chunk: (
                chunk.page_number is None,
                chunk.page_number or 0,
                _natural_chunk_sort_key(chunk.chunk_id),
            ),
        )
    )
