"""Configuration settings and runtime safety checks for the FastAPI HTTP layer."""

from __future__ import annotations

import os
from collections.abc import Mapping
from enum import StrEnum
from pathlib import Path

from pydantic import Field, field_validator, model_validator

from boardgamerules.config import (
    PROJECT_ROOT,
    BaseAppSettings,
    CommaSeparatedTuple,
    NonBoolInt,
    OptionalStr,
)
from boardgamerules.domain.exceptions import DomainValidationError

_MIN_SECRET_KEY_LENGTH = 32
_DEFAULT_SESSION_TTL_SECONDS = 24 * 60 * 60
_MAX_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
_DEFAULT_MAX_UPLOAD_PDF_BYTES = 50 * 1024 * 1024
_DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
_CLOUD_RUNTIME_ENV_KEYS = ("K_SERVICE", "CLOUD_RUN_JOB", "K_REVISION")
_CLOUD_SERVICE_ENV_KEYS = ("K_SERVICE", "K_REVISION")


class AuthMode(StrEnum):
    DEV_LOCAL = "dev_local"
    GOOGLE = "google"


# CONCEPT: [System Design] Fail-Closed Authorization & Dev-Mode Guardrails
# Supporting a zero-config dev_local mode makes local onboarding effortless, but accidentally
# booting in dev_local on Cloud Run would bypass Google OAuth completely. Validating production
# requirements at startup and refusing dev_local when cloud runtime variables exist ensures
# convenience locally without risking fail-open deployments in the cloud.
class ApiSettings(BaseAppSettings):
    auth_mode: AuthMode = AuthMode.DEV_LOCAL
    google_oauth_client_id: OptionalStr = None
    auth_secret_key: OptionalStr = Field(default=None, repr=False)
    session_ttl_seconds: NonBoolInt = Field(
        default=_DEFAULT_SESSION_TTL_SECONDS,
        ge=60,
        le=_MAX_SESSION_TTL_SECONDS,
    )
    admin_emails: CommaSeparatedTuple = ()
    allowed_emails: CommaSeparatedTuple = ()
    enforce_email_allowlist: bool = True
    cors_origins: CommaSeparatedTuple = _DEFAULT_CORS_ORIGINS
    rulebooks_dir: Path = PROJECT_ROOT / "data" / "rulebooks"
    gcs_rulebooks_bucket: OptionalStr = None
    max_upload_pdf_bytes: NonBoolInt = Field(default=_DEFAULT_MAX_UPLOAD_PDF_BYTES, ge=1024)
    port: NonBoolInt = Field(default=8080, ge=1, le=65535)

    @field_validator("admin_emails", "allowed_emails")
    @classmethod
    def _normalize_email_list(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        normalized: list[str] = []
        for email in value:
            cleaned = email.strip().lower()
            local_part, sep, domain_part = cleaned.partition("@")
            if (
                not sep
                or not local_part
                or not domain_part
                or "@" in domain_part
                or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in cleaned)
            ):
                raise ValueError(f"Invalid email address: '{email}'.")
            normalized.append(cleaned)
        return tuple(dict.fromkeys(normalized))

    @field_validator("cors_origins")
    @classmethod
    def _reject_wildcard_cors_origin(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        for origin in value:
            if "*" in origin:
                raise ValueError("Wildcard '*' is not allowed in CORS_ORIGINS.")
        return value

    @model_validator(mode="after")
    def _validate_auth_mode_requirements(self) -> ApiSettings:
        if self.auth_secret_key is not None and len(self.auth_secret_key) < _MIN_SECRET_KEY_LENGTH:
            raise ValueError(
                f"AUTH_SECRET_KEY must be at least {_MIN_SECRET_KEY_LENGTH} characters long."
            )
        if self.auth_mode == AuthMode.GOOGLE:
            if not self.google_oauth_client_id:
                raise ValueError("GOOGLE_OAUTH_CLIENT_ID is required when AUTH_MODE=google.")
            if not self.auth_secret_key:
                raise ValueError("AUTH_SECRET_KEY is required when AUTH_MODE=google.")
        return self


def assert_safe_runtime_auth_mode(
    settings: ApiSettings,
    environ: Mapping[str, str] | None = None,
) -> None:
    if settings.auth_mode != AuthMode.DEV_LOCAL:
        return
    runtime_env = os.environ if environ is None else environ
    detected_keys = [key for key in _CLOUD_RUNTIME_ENV_KEYS if runtime_env.get(key)]
    if detected_keys:
        joined = ", ".join(detected_keys)
        raise DomainValidationError(
            f"AUTH_MODE=dev_local is forbidden in cloud runtimes (detected: {joined}). "
            "Set AUTH_MODE=google with GOOGLE_OAUTH_CLIENT_ID and AUTH_SECRET_KEY."
        )


def assert_safe_cloud_runtime_storage(
    settings: ApiSettings,
    environ: Mapping[str, str] | None = None,
) -> None:
    if settings.gcs_rulebooks_bucket:
        return
    runtime_env = os.environ if environ is None else environ
    detected_keys = [key for key in _CLOUD_SERVICE_ENV_KEYS if runtime_env.get(key)]
    if detected_keys:
        joined = ", ".join(detected_keys)
        raise DomainValidationError(
            f"GCS_RULEBOOKS_BUCKET is required in Cloud Run services (detected: {joined})."
        )
