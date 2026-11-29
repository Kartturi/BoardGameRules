"""FastAPI HTTP API package with Google OAuth 2.0 and local developer login."""

from boardgamerules.api.app import create_app
from boardgamerules.api.auth import (
    AuthService,
    AuthSession,
    GoogleOAuthTokenVerifier,
    GoogleTokenVerifier,
    SessionTokenManager,
    VerifiedGoogleIdentity,
)
from boardgamerules.api.config import (
    ApiSettings,
    AuthMode,
    assert_safe_runtime_auth_mode,
)
from boardgamerules.api.dependencies import AppDependencies
from boardgamerules.api.upload import ManualUploadService, PayloadTooLargeError

__all__ = [
    "ApiSettings",
    "AppDependencies",
    "AuthMode",
    "AuthService",
    "AuthSession",
    "GoogleOAuthTokenVerifier",
    "GoogleTokenVerifier",
    "ManualUploadService",
    "PayloadTooLargeError",
    "SessionTokenManager",
    "VerifiedGoogleIdentity",
    "assert_safe_runtime_auth_mode",
    "create_app",
]
