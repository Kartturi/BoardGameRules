"""Abstract contract for rulebook PDF URL discovery strategies."""

from __future__ import annotations

from abc import ABC, abstractmethod


class RulebookUrlFinder(ABC):
    @abstractmethod
    async def find_pdf_urls(self, game_title: str) -> tuple[str, ...]: ...
