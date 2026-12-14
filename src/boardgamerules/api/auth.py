"""Google OAuth 2.0 ID token verification, stateless JWT sessions, and user persistence."""

from __future__ import annotations

import asyncio
import logging
import secrets
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta

import jwt
from google.auth import exceptions as google_auth_exceptions
from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token

from boardgamerules.api.config import ApiSettings, AuthMode
from boardgamerules.domain.contracts import UserRepository
from boardgamerules.domain.exceptions import (
    AuthenticationError,
    AuthorizationError,
    AuthProviderUnavailableError,
    DomainValidationError,
    StorageOperationError,
)
from boardgamerules.domain.user import UserProfile
from boardgamerules.domain.validators import require_non_blank

_JWT_ALGORITHM = "HS256"
_JWT_ISSUER = "boardgamerules"
_JWT_AUDIENCE = "boardgamerules-api"
_MIN_SECRET_KEY_LENGTH = 32
_MIN_SESSION_TTL_SECONDS = 60
_DEFAULT_SESSION_TTL_SECONDS = 24 * 60 * 60
_FIRST_PRINTABLE_ASCII_CODE = 32
_GOOGLE_VALID_ISSUERS = frozenset({"accounts.google.com", "https://accounts.google.com"})
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class VerifiedGoogleIdentity:
    google_sub: str
    email: str
    display_name: str


@dataclass(frozen=True)
class AuthSession:
    access_token: str
    expires_in: int
    user: UserProfile
    token_type: str = "bearer"


# CONCEPT: [System Design] Stateless JWT Session Authentication & OAuth 2.0 Login
# After verifying a user's Google login token, we save their profile in the database and hand
# back a short-lived signed token (JWT) holding only our internal user_id. Because no login
# state is stored in server memory, any Cloud Run server instance can check the next request
# independently without pinning the user to one machine.
class AuthService:
    def __init__(
        self,
        settings: ApiSettings,
        user_repo: UserRepository,
        token_manager: SessionTokenManager,
        google_verifier: GoogleTokenVerifier | None = None,
    ) -> None:
        self._settings = settings
        self._user_repo = user_repo
        self._token_manager = token_manager
        self._google_verifier = google_verifier
        self._admin_emails = frozenset(settings.admin_emails)
        self._permitted_login_emails = frozenset(settings.allowed_emails) | self._admin_emails

    async def login_with_google(self, id_token: str) -> AuthSession:
        if self._settings.auth_mode != AuthMode.GOOGLE or self._google_verifier is None:
            raise AuthorizationError("Google OAuth login is not enabled in this environment.")

        identity = await self._google_verifier.verify_id_token(id_token)
        self._assert_email_allowed(identity.email, auth_mode=AuthMode.GOOGLE)
        profile = await self._upsert_user(
            google_sub=identity.google_sub,
            email=identity.email,
            display_name=identity.display_name,
        )
        return self._issue_session(profile, auth_mode=AuthMode.GOOGLE)

    async def login_dev_local(self, email: str, display_name: str) -> AuthSession:
        if self._settings.auth_mode != AuthMode.DEV_LOCAL:
            raise AuthorizationError("Local developer login is disabled when AUTH_MODE=google.")

        identity = self._build_dev_local_identity(email, display_name)
        self._assert_email_allowed(identity.email, auth_mode=AuthMode.DEV_LOCAL)
        profile = await self._upsert_user(
            google_sub=identity.google_sub,
            email=identity.email,
            display_name=identity.display_name,
        )
        return self._issue_session(profile, auth_mode=AuthMode.DEV_LOCAL)

    async def get_authenticated_user(self, token: str) -> UserProfile:
        user_id = self._token_manager.verify_token(token)
        profile = await self._user_repo.get_user_by_id(user_id)
        if profile is None:
            raise AuthenticationError("Authenticated user profile was not found.")
        self._assert_email_allowed(profile.email, auth_mode=self._settings.auth_mode)
        return profile

    def is_admin(self, user: UserProfile) -> bool:
        if self._settings.auth_mode == AuthMode.DEV_LOCAL and not self._admin_emails:
            return True
        return user.email.lower() in self._admin_emails

    # CONCEPT: [System Design] Default-Deny Login Allowlist (Fail-Closed Access Control)
    # Checking the caller's email against an explicit allowlist (including admins) on every
    # login and session check ensures only approved accounts can access the app in production,
    # never saving unauthorized profiles and revoking existing JWTs as soon as an email is removed.
    def _assert_email_allowed(self, email: str, *, auth_mode: AuthMode) -> None:
        if not self._settings.enforce_email_allowlist:
            return
        if self._settings.auth_mode == AuthMode.DEV_LOCAL and not self._permitted_login_emails:
            return
        if email.strip().lower() not in self._permitted_login_emails:
            logger.warning(
                "Blocked unauthorized login or session request",
                extra={"auth_mode": auth_mode.value, "reason": "email_not_allowlisted"},
            )
            raise AuthorizationError("Your account is not authorized to access this application.")

    def _build_dev_local_identity(self, email: str, display_name: str) -> VerifiedGoogleIdentity:
        normalized_email = _normalize_email(email)
        clean_display_name = _require_clean_display_name(display_name)
        return VerifiedGoogleIdentity(
            google_sub=f"dev-local:{normalized_email}",
            email=normalized_email,
            display_name=clean_display_name,
        )

    async def _upsert_user(
        self,
        google_sub: str,
        email: str,
        display_name: str,
    ) -> UserProfile:
        existing = await self._user_repo.get_user_by_google_sub(google_sub)
        if existing is not None:
            return await self._update_user_if_changed(
                existing, email=email, display_name=display_name
            )

        return await self._create_user_profile(
            google_sub=google_sub,
            email=email,
            display_name=display_name,
        )

    async def _update_user_if_changed(
        self,
        existing: UserProfile,
        *,
        email: str,
        display_name: str,
    ) -> UserProfile:
        if existing.email == email and existing.display_name == display_name:
            return existing
        updated = replace(existing, email=email, display_name=display_name)
        await self._user_repo.save_user(updated)
        return updated

    async def _create_user_profile(
        self,
        google_sub: str,
        email: str,
        display_name: str,
    ) -> UserProfile:
        new_profile = UserProfile(
            user_id=f"user-{uuid.uuid4().hex[:12]}",
            google_sub=google_sub,
            email=email,
            display_name=display_name,
        )
        try:
            await self._user_repo.save_user(new_profile)
            return new_profile
        except StorageOperationError:
            # Two simultaneous first-time logins can race on the unique google_sub index;
            # re-read the profile saved by the winning request so login stays idempotent.
            concurrent_profile = await self._user_repo.get_user_by_google_sub(google_sub)
            if concurrent_profile is not None:
                return concurrent_profile
            raise

    def _issue_session(self, profile: UserProfile, auth_mode: AuthMode) -> AuthSession:
        access_token = self._token_manager.issue_token(profile.user_id)
        logger.info(
            "Issued user authentication session",
            extra={"user_id": profile.user_id, "auth_mode": auth_mode.value},
        )
        return AuthSession(
            access_token=access_token,
            expires_in=self._token_manager.ttl_seconds,
            user=profile,
        )


class SessionTokenManager:
    def __init__(
        self,
        secret_key: str,
        ttl_seconds: int = _DEFAULT_SESSION_TTL_SECONDS,
    ) -> None:
        require_non_blank(secret_key, "secret_key")
        if len(secret_key) < _MIN_SECRET_KEY_LENGTH:
            raise DomainValidationError(
                f"secret_key must be at least {_MIN_SECRET_KEY_LENGTH} characters long."
            )
        if isinstance(ttl_seconds, bool) or ttl_seconds < _MIN_SESSION_TTL_SECONDS:
            raise DomainValidationError(
                f"ttl_seconds must be an integer >= {_MIN_SESSION_TTL_SECONDS}."
            )
        self._secret_key = secret_key
        self._ttl_seconds = ttl_seconds

    @property
    def ttl_seconds(self) -> int:
        return self._ttl_seconds

    def issue_token(self, user_id: str) -> str:
        require_non_blank(user_id, "user_id")
        issued_at = datetime.now(tz=UTC)
        expires_at = issued_at + timedelta(seconds=self._ttl_seconds)
        payload = {
            "sub": user_id.strip(),
            "iss": _JWT_ISSUER,
            "aud": _JWT_AUDIENCE,
            "iat": issued_at,
            "exp": expires_at,
        }
        return jwt.encode(payload, self._secret_key, algorithm=_JWT_ALGORITHM)

    def verify_token(self, token: str) -> str:
        if not token or not token.strip():
            raise AuthenticationError("Missing authentication token.")
        try:
            claims = jwt.decode(
                token.strip(),
                self._secret_key,
                algorithms=[_JWT_ALGORITHM],
                issuer=_JWT_ISSUER,
                audience=_JWT_AUDIENCE,
                options={"require": ["exp", "sub", "iss", "aud", "iat"]},
            )
        except jwt.PyJWTError as exc:
            raise AuthenticationError("Invalid or expired session token.") from exc

        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject.strip():
            raise AuthenticationError("Session token subject claim is invalid.")
        return subject.strip()


class GoogleTokenVerifier(ABC):
    @abstractmethod
    async def verify_id_token(self, id_token: str) -> VerifiedGoogleIdentity: ...


class GoogleOAuthTokenVerifier(GoogleTokenVerifier):
    def __init__(self, client_id: str) -> None:
        require_non_blank(client_id, "client_id")
        self._client_id = client_id.strip()
        self._transport_request = google_auth_requests.Request()

    async def verify_id_token(self, id_token: str) -> VerifiedGoogleIdentity:
        require_non_blank(id_token, "id_token")
        claims = await asyncio.to_thread(self._verify_sync, id_token.strip())
        return _identity_from_google_claims(claims)

    def _verify_sync(self, token: str) -> dict[str, object]:
        try:
            payload = google_id_token.verify_oauth2_token(
                token,
                self._transport_request,
                audience=self._client_id,
            )
        except google_auth_exceptions.TransportError as exc:
            raise AuthProviderUnavailableError(
                "Google authentication service is temporarily unavailable."
            ) from exc
        except (ValueError, google_auth_exceptions.GoogleAuthError) as exc:
            raise AuthenticationError("Invalid or expired Google ID token.") from exc

        if not isinstance(payload, dict):
            raise AuthenticationError("Invalid Google ID token payload.")
        return payload


def resolve_session_secret_key(settings: ApiSettings) -> str:
    if settings.auth_secret_key:
        return settings.auth_secret_key
    if settings.auth_mode != AuthMode.DEV_LOCAL:
        raise DomainValidationError("AUTH_SECRET_KEY is required when AUTH_MODE=google.")
    logger.warning(
        "AUTH_SECRET_KEY is not set; using an ephemeral dev_local signing secret "
        "(sessions reset on restart and require a single worker process)",
        extra={"auth_mode": settings.auth_mode.value},
    )
    return secrets.token_urlsafe(32)


def _identity_from_google_claims(claims: dict[str, object]) -> VerifiedGoogleIdentity:
    issuer = claims.get("iss")
    if issuer not in _GOOGLE_VALID_ISSUERS:
        raise AuthenticationError("Google ID token issuer is invalid.")

    if claims.get("email_verified") is not True:
        raise AuthenticationError("Google account email must be verified.")

    raw_sub = claims.get("sub")
    raw_email = claims.get("email")
    if not isinstance(raw_sub, str) or not raw_sub.strip():
        raise AuthenticationError("Google ID token is missing subject claim.")
    if not isinstance(raw_email, str) or not raw_email.strip():
        raise AuthenticationError("Google ID token is missing email claim.")

    email = _normalize_email(raw_email)
    display_name = _build_display_name(claims.get("name"), fallback_email=email)
    return VerifiedGoogleIdentity(
        google_sub=raw_sub.strip(),
        email=email,
        display_name=display_name,
    )


def _build_display_name(raw_name: object, *, fallback_email: str) -> str:
    if isinstance(raw_name, str):
        printable = "".join(
            char for char in raw_name if ord(char) >= _FIRST_PRINTABLE_ASCII_CODE
        ).strip()
        if printable:
            return printable
    return fallback_email.split("@", maxsplit=1)[0]


def _normalize_email(raw_email: str) -> str:
    cleaned = raw_email.strip().lower()
    if (
        not cleaned
        or "@" not in cleaned
        or any(char.isspace() for char in cleaned)
        or _contains_control_characters(cleaned)
    ):
        raise DomainValidationError("email must be a valid email address without whitespace.")
    local_part, _, domain_part = cleaned.partition("@")
    if not local_part or not domain_part or "@" in domain_part:
        raise DomainValidationError("email must be a valid email address.")
    return cleaned


def _require_clean_display_name(raw_name: str) -> str:
    cleaned = raw_name.strip()
    if not cleaned or _contains_control_characters(cleaned):
        raise DomainValidationError("display_name must be a non-empty printable string.")
    return cleaned


def _contains_control_characters(value: str) -> bool:
    return any(ord(char) < _FIRST_PRINTABLE_ASCII_CODE for char in value)
