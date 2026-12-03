"""Pydantic v2 HTTP request/response DTO schemas and pure domain mappers."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from boardgamerules.api.auth import AuthSession
from boardgamerules.api.config import AuthMode
from boardgamerules.config import NonBoolInt
from boardgamerules.domain.ai import QuickRecap
from boardgamerules.domain.enums import (
    ManualSource,
    ManualStatus,
    PendingPdfStatus,
    SavedEntryType,
)
from boardgamerules.domain.manual import GameManual, PendingPdfManual
from boardgamerules.domain.rag import RuleAnswer, RuleChunk
from boardgamerules.domain.user import SavedUserEntry, UserProfile
from boardgamerules.orchestrator.models import ResolvedRules, SaveUserEntryRequest

_REQUEST_CONFIG = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)
_RESPONSE_CONFIG = ConfigDict(frozen=True)


# CONCEPT: [Design Pattern] DTO & Anti-Corruption Layer (Pydantic API Schemas)
# Separating HTTP JSON schemas (DTOs) from inner domain dataclasses prevents external API
# payload formats from leaking into core business logic. Explicit request validation rejects
# unknown fields (extra="forbid") and oversized strings before domain services ever run.
class GoogleLoginRequest(BaseModel):
    model_config = _REQUEST_CONFIG
    id_token: str = Field(min_length=1, max_length=8192)


class DevLoginRequest(BaseModel):
    model_config = _REQUEST_CONFIG
    email: str = Field(default="dev@localhost.local", min_length=3, max_length=254)
    display_name: str = Field(default="Local Developer", min_length=1, max_length=120)


class ResolveRulesRequest(BaseModel):
    model_config = _REQUEST_CONFIG
    game_title: str = Field(min_length=1, max_length=200)


class QuickRecapRequest(BaseModel):
    model_config = _REQUEST_CONFIG
    game_title: str = Field(min_length=1, max_length=200)
    top_k: NonBoolInt = Field(default=8, ge=1, le=50)


class AskQuestionRequest(BaseModel):
    model_config = _REQUEST_CONFIG
    game_title: str = Field(min_length=1, max_length=200)
    question: str = Field(min_length=1, max_length=2000)
    top_k: NonBoolInt = Field(default=5, ge=1, le=50)


class SaveUserEntryBody(BaseModel):
    model_config = _REQUEST_CONFIG
    game_title: str = Field(min_length=1, max_length=200)
    entry_type: SavedEntryType
    prompt_or_heading: str = Field(min_length=1, max_length=500)
    content_markdown: str = Field(min_length=1, max_length=100_000)
    source: ManualSource


class HealthResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    status: str


class AuthConfigResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    auth_mode: AuthMode
    google_client_id: str | None


class UserProfileResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    user_id: str
    email: str
    display_name: str
    is_admin: bool
    created_at: datetime


class AuthSessionResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    access_token: str
    token_type: str
    expires_in: int
    user: UserProfileResponse


class GameSummaryResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    manual_id: str
    game_id: str
    game_title: str
    edition: str
    source: ManualSource
    is_verified: bool
    cover_image_data_url: str | None = None
    indexed_at: datetime


class GameListResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    games: list[GameSummaryResponse]
    total: int = Field(ge=0)
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)


class GameManualResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    manual_id: str
    game_id: str
    game_title: str
    source: ManualSource
    edition: str
    status: ManualStatus
    is_verified: bool
    summary_markdown: str
    source_url_or_path: str | None
    bgg_id: int | None
    product_code: str | None
    cover_image_data_url: str | None = None
    indexed_at: datetime


class ResolvedRulesResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    manual: GameManualResponse
    from_cache: bool


class RuleSectionResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    chunk_id: str
    page_number: int | None
    section_title: str | None
    text: str


class GameSectionsResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    game_id: str
    game_title: str
    source: ManualSource
    is_verified: bool
    sections: list[RuleSectionResponse]


class QuickRecapResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    game_title: str
    goal: str
    setup_highlights: list[str]
    turn_summary: list[str]
    key_rules_to_remember: list[str]
    is_grounded: bool
    cited_chunk_ids: list[str]
    markdown: str


class RuleCitationResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    chunk_id: str
    game_id: str
    page_number: int | None
    section_title: str | None
    text: str


class RuleAnswerResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    game_id: str
    question: str
    answer_markdown: str
    citations: list[RuleCitationResponse]
    source: ManualSource
    found_in_rules: bool
    is_verified: bool


class SavedUserEntryResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    entry_id: str
    game_id: str
    game_title: str
    entry_type: SavedEntryType
    prompt_or_heading: str
    content_markdown: str
    source: ManualSource
    created_at: datetime


class UserHistoryListResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    entries: list[SavedUserEntryResponse]


class PendingPdfResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    pending_id: str
    file_key: str
    game_title: str
    edition: str
    status: PendingPdfStatus
    content_sha256: str | None
    error_message: str | None
    created_at: datetime
    processed_at: datetime | None


class PendingPdfListResponse(BaseModel):
    model_config = _RESPONSE_CONFIG
    items: list[PendingPdfResponse]


def user_profile_to_response(profile: UserProfile, *, is_admin: bool) -> UserProfileResponse:
    return UserProfileResponse(
        user_id=profile.user_id,
        email=profile.email,
        display_name=profile.display_name,
        is_admin=is_admin,
        created_at=profile.created_at,
    )


def auth_session_to_response(session: AuthSession, *, is_admin: bool) -> AuthSessionResponse:
    return AuthSessionResponse(
        access_token=session.access_token,
        token_type=session.token_type,
        expires_in=session.expires_in,
        user=user_profile_to_response(session.user, is_admin=is_admin),
    )


def manual_to_summary_response(manual: GameManual) -> GameSummaryResponse:
    return GameSummaryResponse(
        manual_id=manual.manual_id,
        game_id=manual.game_id,
        game_title=manual.game_title,
        edition=manual.edition,
        source=manual.source,
        is_verified=manual.is_verified,
        cover_image_data_url=manual.cover_image_data_url,
        indexed_at=manual.indexed_at,
    )


def manual_to_response(manual: GameManual) -> GameManualResponse:
    return GameManualResponse(
        manual_id=manual.manual_id,
        game_id=manual.game_id,
        game_title=manual.game_title,
        source=manual.source,
        edition=manual.edition,
        status=manual.status,
        is_verified=manual.is_verified,
        summary_markdown=manual.summary_markdown,
        source_url_or_path=manual.source_url_or_path,
        bgg_id=manual.bgg_id,
        product_code=manual.product_code,
        cover_image_data_url=manual.cover_image_data_url,
        indexed_at=manual.indexed_at,
    )


def resolved_rules_to_response(resolved: ResolvedRules) -> ResolvedRulesResponse:
    return ResolvedRulesResponse(
        manual=manual_to_response(resolved.manual),
        from_cache=resolved.from_cache,
    )


def chunk_to_section_response(chunk: RuleChunk) -> RuleSectionResponse:
    return RuleSectionResponse(
        chunk_id=chunk.chunk_id,
        page_number=chunk.page_number,
        section_title=chunk.section_title,
        text=chunk.text,
    )


def quick_recap_to_response(recap: QuickRecap) -> QuickRecapResponse:
    return QuickRecapResponse(
        game_title=recap.game_title,
        goal=recap.goal,
        setup_highlights=list(recap.setup_highlights),
        turn_summary=list(recap.turn_summary),
        key_rules_to_remember=list(recap.key_rules_to_remember),
        is_grounded=recap.is_grounded,
        cited_chunk_ids=list(recap.cited_chunk_ids),
        markdown=recap.to_markdown(),
    )


def rule_answer_to_response(answer: RuleAnswer) -> RuleAnswerResponse:
    return RuleAnswerResponse(
        game_id=answer.game_id,
        question=answer.question,
        answer_markdown=answer.answer_markdown,
        citations=[
            RuleCitationResponse(
                chunk_id=chunk.chunk_id,
                game_id=chunk.game_id,
                page_number=chunk.page_number,
                section_title=chunk.section_title,
                text=chunk.text,
            )
            for chunk in answer.citations
        ],
        source=answer.source,
        found_in_rules=answer.found_in_rules,
        is_verified=answer.is_verified,
    )


def build_save_user_entry_request(
    body: SaveUserEntryBody,
    *,
    user_id: str,
) -> SaveUserEntryRequest:
    return SaveUserEntryRequest(
        user_id=user_id,
        game_title=body.game_title,
        entry_type=body.entry_type,
        prompt_or_heading=body.prompt_or_heading,
        content_markdown=body.content_markdown,
        source=body.source,
    )


def history_entry_to_response(entry: SavedUserEntry) -> SavedUserEntryResponse:
    return SavedUserEntryResponse(
        entry_id=entry.entry_id,
        game_id=entry.game_id,
        game_title=entry.game_title,
        entry_type=entry.entry_type,
        prompt_or_heading=entry.prompt_or_heading,
        content_markdown=entry.content_markdown,
        source=entry.source,
        created_at=entry.created_at,
    )


def pending_pdf_to_response(pending: PendingPdfManual) -> PendingPdfResponse:
    return PendingPdfResponse(
        pending_id=pending.pending_id,
        file_key=pending.file_key,
        game_title=pending.game_title,
        edition=pending.edition,
        status=pending.status,
        content_sha256=pending.content_sha256,
        error_message=pending.error_message,
        created_at=pending.created_at,
        processed_at=pending.processed_at,
    )
