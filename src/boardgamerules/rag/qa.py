"""Grounded RAG question-answering pipeline combining vector retrieval and AI generation."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from boardgamerules.domain.ai import GeneratedRuleAnswer
from boardgamerules.domain.contracts import AiRuleGenerator, RagEngine
from boardgamerules.domain.enums import ManualSource
from boardgamerules.domain.exceptions import DomainValidationError, ManualNotFoundError
from boardgamerules.domain.rag import RuleAnswer, RuleChunk
from boardgamerules.domain.validators import require_canonical_game_id, require_non_blank

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RulebookQuestion:
    game_id: str
    game_title: str
    question: str
    top_k: int = 5
    source: ManualSource = ManualSource.MANUAL_PDF

    def __post_init__(self) -> None:
        require_canonical_game_id(self.game_id)
        require_non_blank(self.game_title, "game_title")
        require_non_blank(self.question, "question")
        if isinstance(self.top_k, bool) or self.top_k < 1:
            raise DomainValidationError("top_k must be an integer >= 1.")


# CONCEPT: [AI Engineering] Grounded RAG Question-Answering Pipeline
# Rather than asking an AI to answer board game rules from its general memory (which often
# mixes up editions or invents house rules), this pipeline first searches the indexed rulebook
# for the most relevant passages. If no passages exist for the game, it fails fast with
# ManualNotFoundError so the caller can use a fallback instead of letting the AI guess.
async def answer_rulebook_question(
    rag_engine: RagEngine,
    ai_generator: AiRuleGenerator,
    query: RulebookQuestion,
) -> RuleAnswer:
    retrieved_chunks = await _retrieve_rulebook_chunks(rag_engine, query)
    generated_answer = await ai_generator.answer_question(
        game_title=query.game_title,
        question=query.question,
        chunks=retrieved_chunks,
    )
    return _build_rule_answer(query, retrieved_chunks, generated_answer)


async def _retrieve_rulebook_chunks(
    rag_engine: RagEngine,
    query: RulebookQuestion,
) -> tuple[RuleChunk, ...]:
    retrieved_chunks = await rag_engine.search_chunks(
        game_id=query.game_id,
        query=query.question,
        top_k=query.top_k,
    )
    if not retrieved_chunks:
        logger.info(
            "No indexed chunks found for game",
            extra={"game_id": query.game_id, "top_k": query.top_k},
        )
        raise ManualNotFoundError(query.game_id)

    logger.info(
        "Retrieved grounded rulebook chunks",
        extra={
            "game_id": query.game_id,
            "chunk_count": len(retrieved_chunks),
            "question_length": len(query.question),
        },
    )
    return retrieved_chunks


def _build_rule_answer(
    query: RulebookQuestion,
    retrieved_chunks: tuple[RuleChunk, ...],
    generated_answer: GeneratedRuleAnswer,
) -> RuleAnswer:
    citations = _select_citations(retrieved_chunks, generated_answer)
    effective_source = (
        query.source if generated_answer.found_in_rules else ManualSource.AI_GENERATED
    )
    return RuleAnswer(
        game_id=query.game_id,
        question=query.question,
        answer_markdown=generated_answer.answer_text,
        citations=citations,
        source=effective_source,
        found_in_rules=generated_answer.found_in_rules,
    )


def _select_citations(
    retrieved_chunks: tuple[RuleChunk, ...],
    generated_answer: GeneratedRuleAnswer,
) -> tuple[RuleChunk, ...]:
    if not generated_answer.found_in_rules:
        return ()
    if generated_answer.cited_chunk_ids:
        chunk_map = {chunk.chunk_id: chunk for chunk in retrieved_chunks}
        cited_chunks = tuple(
            chunk_map[chunk_id]
            for chunk_id in generated_answer.cited_chunk_ids
            if chunk_id in chunk_map
        )
        if cited_chunks:
            return cited_chunks
    return retrieved_chunks
