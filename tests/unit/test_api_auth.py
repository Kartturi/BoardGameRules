"""Unit tests for API settings, Google OAuth verification, JWT sessions, and AuthService."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import jwt
import pytest
from google.auth import exceptions as google_auth_exceptions
from pydantic import ValidationError

from boardgamerules.api.app import _build_rulebook_fetcher, _build_runtime_dependencies
from boardgamerules.api.auth import (
    AuthService,
    GoogleOAuthTokenVerifier,
    GoogleTokenVerifier,
    SessionTokenManager,
    VerifiedGoogleIdentity,
)
from boardgamerules.api.config import (
    ApiSettings,
    AuthMode,
    assert_safe_cloud_runtime_storage,
    assert_safe_runtime_auth_mode,
)
from boardgamerules.api.upload import ManualUploadService, UploadSizeLimitMiddleware
from boardgamerules.db.in_memory import InMemoryPendingPdfRepository, InMemoryUserRepository
from boardgamerules.domain.contracts import PdfStorage
from boardgamerules.domain.enums import PendingPdfStatus
from boardgamerules.domain.exceptions import (
    AuthenticationError,
    AuthorizationError,
    AuthProviderUnavailableError,
    DomainValidationError,
    StorageOperationError,
)
from boardgamerules.domain.user import UserProfile
from boardgamerules.fetcher.config import FetcherSettings
from boardgamerules.fetcher.rulebook_fetcher import InternetRulebookFetcher
from boardgamerules.rag.config import RagSettings

_STRONG_SECRET = "s" * 40


class _FakeGoogleVerifier(GoogleTokenVerifier):
    def __init__(self, identity: VerifiedGoogleIdentity) -> None:
        self._identity = identity

    async def verify_id_token(self, id_token: str) -> VerifiedGoogleIdentity:
        return self._identity


def test_should_load_api_settings_with_defaults_and_comma_separated_env_vars() -> None:
    # Arrange
    environ = {
        "AUTH_MODE": "google",
        "GOOGLE_OAUTH_CLIENT_ID": "client-123.apps.googleusercontent.com",
        "AUTH_SECRET_KEY": _STRONG_SECRET,
        "ADMIN_EMAILS": "Admin@Example.com, second@example.com , admin@example.com",
        "CORS_ORIGINS": "http://localhost:5173, https://app.boardgamerules.dev",
        "PORT": "9090",
    }

    # Act
    defaults = ApiSettings.from_env(environ={})
    loaded = ApiSettings.from_env(environ=environ)

    # Assert
    assert defaults.auth_mode == AuthMode.DEV_LOCAL
    assert defaults.port == 8080
    assert loaded.auth_mode == AuthMode.GOOGLE
    assert loaded.admin_emails == ("admin@example.com", "second@example.com")
    assert loaded.cors_origins == ("http://localhost:5173", "https://app.boardgamerules.dev")
    assert loaded.port == 9090
    assert _STRONG_SECRET not in repr(loaded)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"auth_mode": AuthMode.GOOGLE, "auth_secret_key": _STRONG_SECRET},
        {"auth_mode": AuthMode.GOOGLE, "google_oauth_client_id": "client-123"},
        {"auth_secret_key": "too-short"},
        {"cors_origins": ("*",)},
        {"cors_origins": ("https://*.example.com",)},
        {"admin_emails": ("not-an-email",)},
    ],
)
def test_should_reject_invalid_api_settings_for_google_mode_short_secret_and_wildcard_cors(
    kwargs: dict[str, Any],
) -> None:
    # Arrange / Act / Assert
    with pytest.raises(ValidationError):
        ApiSettings(**kwargs)


def test_should_refuse_dev_local_auth_mode_when_cloud_run_env_vars_are_detected() -> None:
    # Arrange
    dev_settings = ApiSettings(auth_mode=AuthMode.DEV_LOCAL)
    google_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
    )

    # Act / Assert
    assert_safe_runtime_auth_mode(dev_settings, environ={})
    assert_safe_runtime_auth_mode(google_settings, environ={"K_SERVICE": "boardgamerules-api"})
    with pytest.raises(DomainValidationError, match="K_SERVICE"):
        assert_safe_runtime_auth_mode(dev_settings, environ={"K_SERVICE": "boardgamerules-api"})


def test_should_issue_and_verify_jwt_session_token_with_opaque_user_id() -> None:
    # Arrange
    manager = SessionTokenManager(secret_key=_STRONG_SECRET, ttl_seconds=600)

    # Act
    token = manager.issue_token("user-abc123")
    decoded_claims = jwt.decode(
        token,
        _STRONG_SECRET,
        algorithms=["HS256"],
        audience="boardgamerules-api",
        issuer="boardgamerules",
    )
    verified_user_id = manager.verify_token(token)

    # Assert
    assert verified_user_id == "user-abc123"
    assert decoded_claims["sub"] == "user-abc123"
    assert "email" not in decoded_claims
    assert "google_sub" not in decoded_claims


def test_should_reject_tampered_expired_or_missing_exp_jwt_tokens() -> None:
    # Arrange
    manager = SessionTokenManager(secret_key=_STRONG_SECRET, ttl_seconds=600)
    other_manager = SessionTokenManager(secret_key="x" * 40, ttl_seconds=600)
    wrong_sig_token = other_manager.issue_token("user-1")

    now = datetime.now(tz=UTC)
    expired_token = jwt.encode(
        {
            "sub": "user-1",
            "iss": "boardgamerules",
            "aud": "boardgamerules-api",
            "iat": now - timedelta(hours=2),
            "exp": now - timedelta(hours=1),
        },
        _STRONG_SECRET,
        algorithm="HS256",
    )
    no_exp_token = jwt.encode(
        {
            "sub": "user-1",
            "iss": "boardgamerules",
            "aud": "boardgamerules-api",
            "iat": now,
        },
        _STRONG_SECRET,
        algorithm="HS256",
    )

    # Act / Assert
    for bad_token in ("", "not-a-jwt", wrong_sig_token, expired_token, no_exp_token):
        with pytest.raises(AuthenticationError):
            manager.verify_token(bad_token)


@pytest.mark.anyio
async def test_should_verify_google_id_token_claims_and_reject_unverified_or_wrong_issuer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange
    verifier = GoogleOAuthTokenVerifier(client_id="client-123")
    monkeypatch.setattr(
        "boardgamerules.api.auth.google_id_token.verify_oauth2_token",
        lambda token, req, audience: {
            "iss": "https://accounts.google.com",
            "sub": "google-sub-42",
            "email": "Alice@Example.com",
            "email_verified": True,
            "name": "Alice",
        },
    )

    # Act
    identity = await verifier.verify_id_token("valid-token")

    # Assert
    assert identity == VerifiedGoogleIdentity(
        google_sub="google-sub-42",
        email="alice@example.com",
        display_name="Alice",
    )

    monkeypatch.setattr(
        "boardgamerules.api.auth.google_id_token.verify_oauth2_token",
        lambda token, req, audience: {
            "iss": "https://accounts.google.com",
            "sub": "google-sub-42",
            "email": "alice@example.com",
            "email_verified": False,
        },
    )
    with pytest.raises(AuthenticationError, match="verified"):
        await verifier.verify_id_token("unverified-email-token")

    monkeypatch.setattr(
        "boardgamerules.api.auth.google_id_token.verify_oauth2_token",
        lambda token, req, audience: {
            "iss": "https://evil.example.com",
            "sub": "google-sub-42",
            "email": "alice@example.com",
            "email_verified": True,
        },
    )
    with pytest.raises(AuthenticationError, match="issuer"):
        await verifier.verify_id_token("wrong-issuer-token")


@pytest.mark.anyio
async def test_should_raise_auth_provider_unavailable_when_google_jwks_transport_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange
    verifier = GoogleOAuthTokenVerifier(client_id="client-123")

    def _raise_transport_error(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise google_auth_exceptions.TransportError("JWKS endpoint unreachable")

    monkeypatch.setattr(
        "boardgamerules.api.auth.google_id_token.verify_oauth2_token",
        _raise_transport_error,
    )

    # Act / Assert
    with pytest.raises(AuthProviderUnavailableError):
        await verifier.verify_id_token("any-token")


@pytest.mark.anyio
async def test_should_upsert_user_preserving_id_and_recover_from_concurrent_race() -> None:
    # Arrange
    class _RacingUserRepo(InMemoryUserRepository):
        def __init__(self) -> None:
            super().__init__()
            self._race_triggered = False

        async def save_user(self, user: UserProfile) -> None:
            if not self._race_triggered:
                self._race_triggered = True
                winner = UserProfile(
                    user_id="user-winner",
                    google_sub=user.google_sub,
                    email=user.email,
                    display_name="Winner",
                )
                await super().save_user(winner)
                raise StorageOperationError("Duplicate google_sub race")
            await super().save_user(user)

    repo = _RacingUserRepo()
    settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        admin_emails=("admin@example.com",),
        allowed_emails=("player@example.com",),
    )
    token_manager = SessionTokenManager(secret_key=_STRONG_SECRET)
    verifier = _FakeGoogleVerifier(
        VerifiedGoogleIdentity(
            google_sub="google-sub-race",
            email="player@example.com",
            display_name="Updated Name",
        )
    )
    auth_service = AuthService(
        settings=settings,
        user_repo=repo,
        token_manager=token_manager,
        google_verifier=verifier,
    )

    # Act
    first_session = await auth_service.login_with_google("token-1")
    second_session = await auth_service.login_with_google("token-2")

    # Assert
    assert first_session.user.user_id == "user-winner"
    assert second_session.user.user_id == "user-winner"
    assert second_session.user.created_at == first_session.user.created_at
    assert second_session.user.display_name == "Updated Name"
    assert auth_service.is_admin(second_session.user) is False


@pytest.mark.anyio
async def test_should_enforce_fail_closed_admin_check_in_google_mode() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        admin_emails=("boss@example.com",),
    )
    auth_service = AuthService(
        settings=settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-1",
                email="boss@example.com",
                display_name="Boss",
            )
        ),
    )
    regular_user = UserProfile(
        user_id="user-regular",
        google_sub="sub-2",
        email="player@example.com",
        display_name="Player",
    )

    # Act
    admin_session = await auth_service.login_with_google("boss-token")

    # Assert
    assert auth_service.is_admin(admin_session.user) is True
    assert auth_service.is_admin(regular_user) is False
    with pytest.raises(AuthorizationError):
        await auth_service.login_dev_local("dev@localhost.local", "Dev")


def test_should_load_api_settings_from_dotenv_with_empty_admin_emails_and_cors_list(
    tmp_path: Path,
) -> None:
    # Arrange
    dotenv_file = tmp_path / ".env"
    dotenv_file.write_text(
        'AUTH_MODE="dev_local"\n'
        'ADMIN_EMAILS=""\n'
        'CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173"\n',
        encoding="utf-8",
    )

    # Act
    loaded = ApiSettings.from_env(environ={}, dotenv_path=dotenv_file)

    # Assert
    assert loaded.auth_mode == AuthMode.DEV_LOCAL
    assert loaded.admin_emails == ()
    assert loaded.cors_origins == ("http://localhost:5173", "http://127.0.0.1:5173")


@pytest.mark.anyio
async def test_should_build_internet_rulebook_fetcher_with_valid_pdf_downloader_wiring() -> None:
    # Arrange
    api_settings = ApiSettings(auth_mode=AuthMode.DEV_LOCAL)
    fetcher_settings = FetcherSettings()

    # Act
    async with httpx.AsyncClient() as http_client:
        fetcher = _build_rulebook_fetcher(api_settings, fetcher_settings, http_client)

    # Assert
    assert isinstance(fetcher, InternetRulebookFetcher)


@pytest.mark.anyio
async def test_should_fail_fast_in_google_mode_when_mongodb_settings_are_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange
    google_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
    )
    rag_without_mongo = RagSettings(
        qdrant_url=":memory:",
        qdrant_collection_name="rulebook_chunks",
        qdrant_vector_size=768,
        gemini_embedding_model="gemini-embedding-001",
    )
    monkeypatch.setattr(
        "boardgamerules.api.app._load_rag_settings",
        lambda _api_settings: rag_without_mongo,
    )

    # Act / Assert
    with pytest.raises(DomainValidationError, match="MONGODB_URI"):
        async with _build_runtime_dependencies(google_settings):
            pass


@pytest.mark.anyio
async def test_should_mark_pending_pdf_failed_when_upload_storage_write_raises() -> None:
    # Arrange
    class _FailingPdfStorage(PdfStorage):
        async def list_unprocessed_keys(self) -> tuple[str, ...]:
            return ()

        async def read_pdf_bytes(self, file_key: str) -> bytes:
            return b""

        async def save_incoming_pdf(self, file_key: str, pdf_bytes: bytes) -> None:
            raise StorageOperationError("Disk full")

        async def move_to_processed(self, file_key: str) -> None:
            pass

        async def move_to_failed(self, file_key: str) -> None:
            pass

    pending_repo = InMemoryPendingPdfRepository()
    service = ManualUploadService(
        pdf_storage=_FailingPdfStorage(),
        pending_repo=pending_repo,
        max_upload_pdf_bytes=1024 * 1024,
    )

    # Act
    with pytest.raises(StorageOperationError, match="Disk full"):
        await service.queue_uploaded_pdf(
            game_title="Catan",
            edition="standard",
            pdf_bytes=b"%PDF-1.7 sample",
        )

    # Assert
    pending_keys = await pending_repo.list_pending_pdfs()
    assert pending_keys == ()
    stored = list(pending_repo._pending_pdfs.values())
    assert len(stored) == 1
    assert stored[0].status == PendingPdfStatus.FAILED
    assert stored[0].error_message is not None


@pytest.mark.anyio
async def test_should_enforce_upload_size_limit_middleware_on_header_and_stream() -> None:
    # Arrange
    async def _echo_app(scope: Any, receive: Any, send: Any) -> None:
        while True:
            message = await receive()
            if not message.get("more_body", False):
                break
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    middleware = UploadSizeLimitMiddleware(
        _echo_app,
        upload_path="/api/v1/admin/manuals/upload",
        max_pdf_bytes=100,
        multipart_overhead_bytes=50,
    )

    # Act 1: Content-Length header pre-check with trailing slash
    sent_header_check: list[dict[str, Any]] = []

    async def _capture_header(message: Any) -> None:
        sent_header_check.append(message)

    async def _noop_receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    await middleware(
        {
            "type": "http",
            "path": "/api/v1/admin/manuals/upload/",
            "headers": [(b"content-length", b"200")],
        },
        _noop_receive,
        _capture_header,
    )

    # Act 2: Streamed chunked upload without Content-Length exceeding 150 bytes
    chunks = iter(
        [
            {"type": "http.request", "body": b"a" * 100, "more_body": True},
            {"type": "http.request", "body": b"b" * 100, "more_body": False},
        ]
    )
    sent_stream_check: list[dict[str, Any]] = []

    async def _capture_stream(message: Any) -> None:
        sent_stream_check.append(message)

    async def _stream_receive() -> dict[str, Any]:
        return next(chunks)

    await middleware(
        {"type": "http", "path": "/api/v1/admin/manuals/upload", "headers": []},
        _stream_receive,
        _capture_stream,
    )

    # Assert
    assert sent_header_check[0]["status"] == 413
    assert sent_stream_check[0]["status"] == 413


@pytest.mark.anyio
async def test_should_wire_primary_catalog_finder_without_gemini_key() -> None:
    # Arrange
    from boardgamerules.fetcher.onejour_provider import OneJourOneJeuUrlFinder

    api_settings = ApiSettings(auth_mode=AuthMode.DEV_LOCAL)

    # Act
    async with httpx.AsyncClient() as http_client:
        fetcher = _build_rulebook_fetcher(
            api_settings,
            FetcherSettings(),
            http_client,
        )

    # Assert
    assert isinstance(fetcher, InternetRulebookFetcher)
    assert isinstance(fetcher._url_finder, OneJourOneJeuUrlFinder)


def test_should_load_allowed_emails_and_default_enforce_allowlist_true_in_api_settings() -> None:
    # Arrange
    environ = {
        "ALLOWED_EMAILS": "Alice@Example.com, bob@example.com , alice@example.com",
    }

    # Act
    defaults = ApiSettings.from_env(environ={})
    loaded = ApiSettings.from_env(environ=environ)

    # Assert
    assert defaults.enforce_email_allowlist is True
    assert defaults.allowed_emails == ()
    assert loaded.enforce_email_allowlist is True
    assert loaded.allowed_emails == ("alice@example.com", "bob@example.com")


@pytest.mark.parametrize(
    "invalid_emails",
    [
        ("not-an-email",),
        ("missing-domain@",),
        ("@missing-local.com",),
        ("two@@example.com",),
    ],
)
def test_should_reject_invalid_emails_in_allowed_emails_setting(
    invalid_emails: tuple[str, ...],
) -> None:
    # Arrange / Act / Assert
    with pytest.raises(ValidationError):
        ApiSettings(allowed_emails=invalid_emails)


def test_should_fail_fast_when_cloud_run_api_service_is_missing_gcs_bucket() -> None:
    # Arrange
    missing_bucket = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
    )
    with_bucket = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        gcs_rulebooks_bucket="boardgamerules-pdfs",
    )

    # Act / Assert
    assert_safe_cloud_runtime_storage(missing_bucket, environ={})
    assert_safe_cloud_runtime_storage(with_bucket, environ={"K_SERVICE": "boardgamerules-api"})
    with pytest.raises(DomainValidationError, match="GCS_RULEBOOKS_BUCKET"):
        assert_safe_cloud_runtime_storage(
            missing_bucket, environ={"K_SERVICE": "boardgamerules-api"}
        )


@pytest.mark.anyio
async def test_should_deny_non_allowlisted_google_login_without_persisting_user() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        admin_emails=("admin@example.com",),
        allowed_emails=("friend@example.com",),
    )
    auth_service = AuthService(
        settings=settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-unlisted",
                email="stranger@example.com",
                display_name="Stranger",
            )
        ),
    )

    # Act / Assert
    with pytest.raises(AuthorizationError, match="not authorized"):
        await auth_service.login_with_google("stranger-token")
    assert await repo.get_user_by_google_sub("sub-unlisted") is None


@pytest.mark.anyio
async def test_should_allow_admin_and_allowlisted_emails_and_fail_closed_when_empty() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    empty_allowlist_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
    )
    empty_auth_service = AuthService(
        settings=empty_allowlist_settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-anyone",
                email="anyone@example.com",
                display_name="Anyone",
            )
        ),
    )

    # Act / Assert: empty allowlist in google mode fails closed
    with pytest.raises(AuthorizationError, match="not authorized"):
        await empty_auth_service.login_with_google("anyone-token")

    # Arrange: admin + allowlisted emails are both permitted
    allowlist_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        admin_emails=("admin@example.com",),
        allowed_emails=("player@example.com",),
    )
    admin_auth = AuthService(
        settings=allowlist_settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-admin",
                email="admin@example.com",
                display_name="Admin",
            )
        ),
    )
    player_auth = AuthService(
        settings=allowlist_settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-player",
                email="player@example.com",
                display_name="Player",
            )
        ),
    )

    # Act
    admin_session = await admin_auth.login_with_google("admin-token")
    player_session = await player_auth.login_with_google("player-token")

    # Assert
    assert admin_auth.is_admin(admin_session.user) is True
    assert player_auth.is_admin(player_session.user) is False


@pytest.mark.anyio
async def test_should_revoke_existing_jwt_session_when_email_is_removed_from_allowlist() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    token_manager = SessionTokenManager(secret_key=_STRONG_SECRET)
    initial_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        allowed_emails=("player@example.com",),
    )
    initial_auth = AuthService(
        settings=initial_settings,
        user_repo=repo,
        token_manager=token_manager,
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-player",
                email="player@example.com",
                display_name="Player",
            )
        ),
    )
    session = await initial_auth.login_with_google("player-token")

    updated_settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        allowed_emails=("other@example.com",),
    )
    updated_auth = AuthService(
        settings=updated_settings,
        user_repo=repo,
        token_manager=token_manager,
    )

    # Act / Assert
    with pytest.raises(AuthorizationError, match="not authorized"):
        await updated_auth.get_authenticated_user(session.access_token)


@pytest.mark.anyio
async def test_should_allow_any_verified_google_email_when_allowlist_enforcement_is_off() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    settings = ApiSettings(
        auth_mode=AuthMode.GOOGLE,
        google_oauth_client_id="client-123",
        auth_secret_key=_STRONG_SECRET,
        enforce_email_allowlist=False,
    )
    auth_service = AuthService(
        settings=settings,
        user_repo=repo,
        token_manager=SessionTokenManager(secret_key=_STRONG_SECRET),
        google_verifier=_FakeGoogleVerifier(
            VerifiedGoogleIdentity(
                google_sub="sub-public",
                email="public@example.com",
                display_name="Public Player",
            )
        ),
    )

    # Act
    session = await auth_service.login_with_google("public-token")

    # Assert
    assert session.user.email == "public@example.com"


@pytest.mark.anyio
async def test_should_enforce_allowlist_in_dev_local_when_configured_and_allow_when_empty() -> None:
    # Arrange
    repo = InMemoryUserRepository()
    token_manager = SessionTokenManager(secret_key=_STRONG_SECRET)
    open_dev_auth = AuthService(
        settings=ApiSettings(auth_mode=AuthMode.DEV_LOCAL),
        user_repo=repo,
        token_manager=token_manager,
    )
    restricted_dev_auth = AuthService(
        settings=ApiSettings(
            auth_mode=AuthMode.DEV_LOCAL,
            allowed_emails=("allowed@localhost.local",),
        ),
        user_repo=repo,
        token_manager=token_manager,
    )

    # Act / Assert
    open_session = await open_dev_auth.login_dev_local("anyone@localhost.local", "Anyone")
    assert open_session.user.email == "anyone@localhost.local"

    allowed_session = await restricted_dev_auth.login_dev_local(
        "allowed@localhost.local", "Allowed"
    )
    assert allowed_session.user.email == "allowed@localhost.local"

    with pytest.raises(AuthorizationError, match="not authorized"):
        await restricted_dev_auth.login_dev_local("blocked@localhost.local", "Blocked")
