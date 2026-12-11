"""Game catalog search, rule resolution, rulebook section viewer, Quick Recap, and RAG Q&A."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Query

from boardgamerules.api.dependencies import (
    AppDependencies,
    get_current_user,
    get_dependencies,
)
from boardgamerules.api.schemas import (
    AskQuestionRequest,
    GameListResponse,
    GameManualResponse,
    GameSectionsResponse,
    QuickRecapRequest,
    QuickRecapResponse,
    ResolvedRulesResponse,
    ResolveRulesRequest,
    RuleAnswerResponse,
    chunk_to_section_response,
    manual_to_response,
    manual_to_summary_response,
    quick_recap_to_response,
    resolved_rules_to_response,
    rule_answer_to_response,
)
from boardgamerules.domain.exceptions import ManualNotFoundError
from boardgamerules.domain.manual import GameManual
from boardgamerules.domain.validators import normalize_game_id

# CONCEPT: [System Design] Defense-in-Depth Router Authentication
# Enforcing authentication at the APIRouter level ensures all child endpoints are guarded
# by default, preventing accidental public exposure of new routes added in the future.
router = APIRouter(
    prefix="/api/v1/games",
    tags=["games"],
    dependencies=[Depends(get_current_user)],
)


@router.get("", response_model=GameListResponse)
async def list_games(
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
    query: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> GameListResponse:
    manuals = await dependencies.manual_repo.list_manuals()
    filtered = _filter_manuals(manuals, query)
    page = filtered[offset : offset + limit]
    return GameListResponse(
        games=[manual_to_summary_response(manual) for manual in page],
        total=len(filtered),
        limit=limit,
        offset=offset,
    )


@router.get("/{game_id}", response_model=GameManualResponse)
async def get_cached_game_manual(
    game_id: Annotated[str, Path(min_length=1, max_length=200)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> GameManualResponse:
    manual = await dependencies.orchestrator.get_cached_manual(game_id)
    return manual_to_response(manual)


@router.get("/{game_id}/sections", response_model=GameSectionsResponse)
async def get_game_rule_sections(
    game_id: Annotated[str, Path(min_length=1, max_length=200)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> GameSectionsResponse:
    manual = await _require_active_manual(game_id, dependencies)
    chunks = await dependencies.rag_engine.list_game_chunks(manual.game_id)
    return GameSectionsResponse(
        game_id=manual.game_id,
        game_title=manual.game_title,
        source=manual.source,
        is_verified=manual.is_verified,
        sections=[chunk_to_section_response(chunk) for chunk in chunks],
    )


@router.post("/resolve", response_model=ResolvedRulesResponse)
async def resolve_game_rules(
    body: ResolveRulesRequest,
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> ResolvedRulesResponse:
    resolved = await dependencies.orchestrator.resolve_rules(body.game_title)
    return resolved_rules_to_response(resolved)


@router.post("/recap", response_model=QuickRecapResponse)
async def generate_game_quick_recap(
    body: QuickRecapRequest,
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> QuickRecapResponse:
    recap = await dependencies.orchestrator.generate_quick_recap(
        game_title=body.game_title,
        top_k=body.top_k,
    )
    return quick_recap_to_response(recap)


@router.post("/ask", response_model=RuleAnswerResponse)
async def ask_game_question(
    body: AskQuestionRequest,
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> RuleAnswerResponse:
    answer = await dependencies.orchestrator.ask_question(
        game_title=body.game_title,
        question=body.question,
        top_k=body.top_k,
    )
    return rule_answer_to_response(answer)


async def _require_active_manual(
    game_id: str,
    dependencies: AppDependencies,
) -> GameManual:
    canonical_id = normalize_game_id(game_id)
    manual = await dependencies.manual_repo.get_active_manual(canonical_id)
    if manual is None:
        raise ManualNotFoundError(canonical_id)
    return manual


def _filter_manuals(
    manuals: tuple[GameManual, ...],
    query: str | None,
) -> tuple[GameManual, ...]:
    if not query or not query.strip():
        return manuals
    needle = query.strip().lower()
    return tuple(
        manual
        for manual in manuals
        if needle in manual.game_title.lower() or needle in manual.game_id.lower()
    )
