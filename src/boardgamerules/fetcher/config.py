"""Environment-driven settings for the internet rulebook fetcher module."""

from __future__ import annotations

from pydantic import AliasChoices, Field

from boardgamerules.config import (
    BaseAppSettings,
    NonBlankStr,
    NonBoolFloat,
    NonBoolInt,
    OptionalStr,
)

_DEFAULT_GEMINI_SEARCH_MODEL = "gemini-3.5-flash-lite"
_DEFAULT_USER_AGENT = "BoardGameRules/0.1"
_DEFAULT_MAX_PDF_BYTES = 50 * 1024 * 1024


class FetcherSettings(BaseAppSettings):
    gemini_api_key: OptionalStr = Field(default=None, repr=False)
    gemini_search_model: NonBlankStr = _DEFAULT_GEMINI_SEARCH_MODEL
    use_vertexai: bool = Field(
        default=False,
        validation_alias=AliasChoices("GOOGLE_GENAI_USE_VERTEXAI", "use_vertexai"),
    )
    http_timeout_seconds: NonBoolFloat = Field(default=15.0, gt=0.0)
    max_pdf_bytes: NonBoolInt = Field(default=_DEFAULT_MAX_PDF_BYTES, ge=1)
    max_redirects: NonBoolInt = Field(default=5, ge=0)
    max_candidates: NonBoolInt = Field(default=5, ge=1)
    user_agent: NonBlankStr = _DEFAULT_USER_AGENT
