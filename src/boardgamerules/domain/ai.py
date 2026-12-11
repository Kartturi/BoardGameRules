"""AI-generated rulebook fallback, quick recap, and rule answer domain entities."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from boardgamerules.domain.enums import ManualSource
from boardgamerules.domain.exceptions import DomainValidationError
from boardgamerules.domain.validators import require_non_blank


@dataclass(frozen=True)
class GeneratedRulebook:
    game_title: str
    overview: str
    setup_steps: tuple[str, ...]
    turn_structure: tuple[str, ...]
    winning_condition: str
    key_rules: tuple[str, ...] = ()
    source: ManualSource = ManualSource.AI_GENERATED

    def __post_init__(self) -> None:
        require_non_blank(self.game_title, "game_title")
        require_non_blank(self.overview, "overview")
        object.__setattr__(
            self,
            "setup_steps",
            _validate_string_tuple(self.setup_steps, "setup_steps", allow_empty=False),
        )
        object.__setattr__(
            self,
            "turn_structure",
            _validate_string_tuple(self.turn_structure, "turn_structure", allow_empty=False),
        )
        require_non_blank(self.winning_condition, "winning_condition")
        object.__setattr__(
            self,
            "key_rules",
            _validate_string_tuple(self.key_rules, "key_rules", allow_empty=True),
        )

    @property
    def is_verified(self) -> bool:
        return self.source != ManualSource.AI_GENERATED

    def to_markdown(self) -> str:
        lines = [
            f"# {self.game_title}",
            "",
            "## Overview",
            self.overview,
            *_format_numbered_section("Setup", self.setup_steps),
            *_format_numbered_section("Turn Structure", self.turn_structure),
            "",
            "## Winning Condition",
            self.winning_condition,
            *_format_bullet_section("Key Rules", self.key_rules),
        ]
        return "\n".join(lines)


@dataclass(frozen=True)
class QuickRecap:
    game_title: str
    goal: str
    turn_summary: tuple[str, ...]
    setup_highlights: tuple[str, ...] = ()
    key_rules_to_remember: tuple[str, ...] = ()
    is_grounded: bool = False
    cited_chunk_ids: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        require_non_blank(self.game_title, "game_title")
        require_non_blank(self.goal, "goal")
        object.__setattr__(
            self,
            "turn_summary",
            _validate_string_tuple(self.turn_summary, "turn_summary", allow_empty=False),
        )
        object.__setattr__(
            self,
            "setup_highlights",
            _validate_string_tuple(self.setup_highlights, "setup_highlights", allow_empty=True),
        )
        object.__setattr__(
            self,
            "key_rules_to_remember",
            _validate_string_tuple(
                self.key_rules_to_remember, "key_rules_to_remember", allow_empty=True
            ),
        )
        object.__setattr__(
            self,
            "cited_chunk_ids",
            _validate_string_tuple(self.cited_chunk_ids, "cited_chunk_ids", allow_empty=True),
        )
        if not self.is_grounded and self.cited_chunk_ids:
            raise DomainValidationError("cited_chunk_ids must be empty when is_grounded is False.")

    def to_markdown(self) -> str:
        lines = [
            f"# {self.game_title} — Quick Recap",
            "",
            "## Goal",
            self.goal,
            *_format_bullet_section("Setup Highlights", self.setup_highlights),
            *_format_numbered_section("Turn Summary", self.turn_summary),
            *_format_bullet_section("Key Rules to Remember", self.key_rules_to_remember),
        ]
        return "\n".join(lines)


@dataclass(frozen=True)
class GeneratedRuleAnswer:
    answer_text: str
    found_in_rules: bool
    cited_chunk_ids: tuple[str, ...] = ()
    is_grounded: bool = True

    def __post_init__(self) -> None:
        require_non_blank(self.answer_text, "answer_text")
        object.__setattr__(
            self,
            "cited_chunk_ids",
            _validate_string_tuple(self.cited_chunk_ids, "cited_chunk_ids", allow_empty=True),
        )
        if not self.is_grounded and self.found_in_rules:
            raise DomainValidationError("found_in_rules cannot be True when is_grounded is False.")
        if (not self.is_grounded or not self.found_in_rules) and self.cited_chunk_ids:
            raise DomainValidationError(
                "cited_chunk_ids must be empty when ungrounded or not found in rules."
            )


def _validate_string_tuple(
    items: Sequence[str] | Any,
    field_name: str,
    allow_empty: bool = True,
) -> tuple[str, ...]:
    if items is None:
        if allow_empty:
            return ()
        raise DomainValidationError(f"{field_name} must contain at least 1 item.")

    coerced = tuple(items)
    if not coerced and not allow_empty:
        raise DomainValidationError(f"{field_name} must contain at least 1 item.")

    for item in coerced:
        require_non_blank(item, field_name)
    return coerced


def _format_numbered_section(heading: str, items: Sequence[str]) -> list[str]:
    if not items:
        return []
    return ["", f"## {heading}", *(f"{index}. {item}" for index, item in enumerate(items, start=1))]


def _format_bullet_section(heading: str, items: Sequence[str]) -> list[str]:
    if not items:
        return []
    return ["", f"## {heading}", *(f"- {item}" for item in items)]
