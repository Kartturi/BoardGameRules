"""Configuration settings for Gemini AI rule generation and recap synthesis."""

from __future__ import annotations

from pydantic import AliasChoices, Field

from boardgamerules.config import (
    BaseAppSettings,
    NonBlankStr,
    NonBoolFloat,
    NonBoolInt,
    OptionalStr,
)

_DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
_DEFAULT_TEMPERATURE = 0.2
_DEFAULT_MAX_OUTPUT_TOKENS = 4096
_DEFAULT_MAX_CONTEXT_CHARS = 40_000
_DEFAULT_MAX_RETRIES = 2
_DEFAULT_BASE_RETRY_SECONDS = 2.0
_DEFAULT_MAX_RETRY_WAIT_SECONDS = 10.0


class AiSettings(BaseAppSettings):
    gemini_api_key: OptionalStr = Field(default=None, repr=False)
    gemini_model: NonBlankStr = _DEFAULT_GEMINI_MODEL
    use_vertexai: bool = Field(
        default=False,
        validation_alias=AliasChoices("GOOGLE_GENAI_USE_VERTEXAI", "use_vertexai"),
    )
    google_cloud_project: OptionalStr = None
    google_cloud_location: OptionalStr = None
    temperature: NonBoolFloat = Field(default=_DEFAULT_TEMPERATURE, ge=0.0, le=2.0)
    max_output_tokens: NonBoolInt = Field(default=_DEFAULT_MAX_OUTPUT_TOKENS, ge=256)
    max_context_chars: NonBoolInt = Field(default=_DEFAULT_MAX_CONTEXT_CHARS, ge=500)
    max_retries: NonBoolInt = Field(default=_DEFAULT_MAX_RETRIES, ge=0)
    base_retry_seconds: NonBoolFloat = Field(default=_DEFAULT_BASE_RETRY_SECONDS, ge=0.0)
    max_retry_wait_seconds: NonBoolFloat = Field(default=_DEFAULT_MAX_RETRY_WAIT_SECONDS, ge=0.0)
