"""Pydantic v2 structured output schemas and domain anti-corruption mappers."""

from __future__ import annotations

from collections.abc import Sequence

from pydantic import BaseModel, Field

from boardgamerules.domain.ai import GeneratedRuleAnswer, GeneratedRulebook, QuickRecap
from boardgamerules.domain.enums import ManualSource
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    DomainValidationError,
    UnknownGameError,
)


# CONCEPT: [AI Engineering] Abstention & Known-Entity Gating
# Giving the model an explicit boolean exit door (is_known_game) lets it admit when a requested
# title is gibberish or an unknown game instead of being forced by a rigid JSON schema to invent
# fake rules. Real classic games without PDFs (like Rummy) still pass through cleanly.
class FallbackRulesSchema(BaseModel):
    is_known_game: bool = Field(
        default=True,
        description=(
            "True only if this is a real, recognized board or card game whose rules you know. "
            "False for gibberish, random words, or unfamiliar titles."
        ),
    )
    overview: str = Field(
        description="High-level summary of the game theme, components, and objective."
    )
    setup_steps: list[str] = Field(
        description="Step-by-step instructions to set up the game board and player components."
    )
    turn_structure: list[str] = Field(
        description="Ordered phases or actions players take on their turn."
    )
    winning_condition: str = Field(
        description="Exact end-game trigger and condition for declaring a winner."
    )
    key_rules: list[str] = Field(
        default_factory=list,
        description="Important edge cases, special actions, or frequently forgotten rules.",
    )


class QuickRecapSchema(BaseModel):
    is_known_game: bool = Field(
        default=True,
        description=(
            "True for grounded recaps or real, recognized games whose rules you know. "
            "False only for ungrounded recaps of gibberish, random words, or unfamiliar titles."
        ),
    )
    goal: str = Field(description="Plain-text one-to-two sentence summary of the game objective.")
    setup_highlights: list[str] = Field(
        default_factory=list,
        description="Plain-text key initial setup highlights players need to know.",
    )
    turn_summary: list[str] = Field(
        description="Plain-text concise summary of what players do on their turn."
    )
    key_rules_to_remember: list[str] = Field(
        default_factory=list,
        description="Plain-text crucial rules and scoring reminders.",
    )
    cited_chunk_ids: list[str] = Field(
        default_factory=list,
        description="Identifiers of rulebook chunks directly supporting this recap.",
    )


class RuleAnswerSchema(BaseModel):
    answer: str = Field(
        description=(
            "Clear, natural, table-friendly Markdown answer to the player's rule question "
            "(direct answer first, concise bullets or steps when helpful, bold key terms)."
        )
    )
    found_in_rules: bool = Field(
        description="Whether the answer was explicitly found in the provided rulebook excerpts."
    )
    cited_chunk_ids: list[str] = Field(
        default_factory=list,
        description="Identifiers of rulebook chunks directly supporting the answer.",
    )


# CONCEPT: [Design Pattern] Anti-Corruption Layer (Pydantic Schema to Domain Mapper)
# External LLM responses arrive as unvalidated JSON dictionaries. Using Pydantic models as an
# intermediate parsing layer and mapping them through explicit sanitizers insulates the pure
# domain layer from malformed outputs, strips whitespace, drops empty items, and prevents
# hallucinated citation IDs from corrupting verified rulebook citations.
def map_fallback_rules_to_domain(
    schema: FallbackRulesSchema,
    game_title: str,
    *,
    source: ManualSource = ManualSource.AI_GENERATED,
    is_grounded: bool = False,
) -> GeneratedRulebook:
    clean_title = game_title.strip()
    if not is_grounded and not schema.is_known_game:
        raise UnknownGameError(clean_title)

    try:
        return GeneratedRulebook(
            game_title=clean_title,
            overview=schema.overview.strip(),
            setup_steps=_clean_string_list(schema.setup_steps),
            turn_structure=_clean_string_list(schema.turn_structure),
            winning_condition=schema.winning_condition.strip(),
            key_rules=_clean_string_list(schema.key_rules),
            source=source,
        )
    except DomainValidationError as exc:
        raise AiGenerationError(
            f"Generated fallback rules for '{game_title}' failed validation: {exc}"
        ) from exc


def map_quick_recap_to_domain(
    schema: QuickRecapSchema,
    game_title: str,
    allowed_chunk_ids: Sequence[str],
    is_grounded: bool,
) -> QuickRecap:
    clean_title = game_title.strip()
    if not is_grounded and not schema.is_known_game:
        raise UnknownGameError(clean_title)

    if not is_grounded:
        cited_ids: tuple[str, ...] = ()
        effective_is_grounded = False
    else:
        cited_ids = _filter_cited_chunk_ids(schema.cited_chunk_ids, allowed_chunk_ids)
        effective_is_grounded = bool(cited_ids)

    try:
        return QuickRecap(
            game_title=clean_title,
            goal=schema.goal.strip(),
            setup_highlights=_clean_string_list(schema.setup_highlights),
            turn_summary=_clean_string_list(schema.turn_summary),
            key_rules_to_remember=_clean_string_list(schema.key_rules_to_remember),
            is_grounded=effective_is_grounded,
            cited_chunk_ids=cited_ids,
        )
    except DomainValidationError as exc:
        raise AiGenerationError(
            f"Generated quick recap for '{game_title}' failed validation: {exc}"
        ) from exc


def map_rule_answer_to_domain(
    schema: RuleAnswerSchema,
    allowed_chunk_ids: Sequence[str],
    is_grounded: bool,
) -> GeneratedRuleAnswer:
    if not is_grounded:
        found_in_rules = False
        cited_ids = ()
    else:
        found_in_rules = bool(schema.found_in_rules)
        if not found_in_rules:
            cited_ids = ()
        else:
            cited_ids = _filter_cited_chunk_ids(schema.cited_chunk_ids, allowed_chunk_ids)

    try:
        return GeneratedRuleAnswer(
            answer_text=schema.answer.strip(),
            found_in_rules=found_in_rules,
            cited_chunk_ids=cited_ids,
            is_grounded=is_grounded,
        )
    except DomainValidationError as exc:
        raise AiGenerationError(f"Generated rule answer failed validation: {exc}") from exc


def _clean_string_list(items: Sequence[str]) -> tuple[str, ...]:
    cleaned: list[str] = []
    for item in items:
        stripped = item.strip()
        if stripped:
            cleaned.append(stripped)
    return tuple(cleaned)


def _filter_cited_chunk_ids(
    cited_ids: Sequence[str],
    allowed_ids: Sequence[str],
) -> tuple[str, ...]:
    allowed_set = set(allowed_ids)
    seen: set[str] = set()
    result: list[str] = []
    for raw_id in cited_ids:
        cleaned_id = raw_id.strip()
        if cleaned_id in allowed_set and cleaned_id not in seen:
            seen.add(cleaned_id)
            result.append(cleaned_id)
    return tuple(result)
