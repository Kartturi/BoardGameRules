"""Authentication routes for Google OAuth 2.0, local developer login, and session lookup."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from boardgamerules.api.config import AuthMode
from boardgamerules.api.dependencies import (
    AppDependencies,
    get_current_user,
    get_dependencies,
)
from boardgamerules.api.schemas import (
    AuthConfigResponse,
    AuthSessionResponse,
    DevLoginRequest,
    GoogleLoginRequest,
    UserProfileResponse,
    auth_session_to_response,
    user_profile_to_response,
)
from boardgamerules.domain.user import UserProfile

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.get("/config", response_model=AuthConfigResponse)
async def get_auth_config(
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> AuthConfigResponse:
    settings = dependencies.settings
    google_client_id = (
        settings.google_oauth_client_id if settings.auth_mode == AuthMode.GOOGLE else None
    )
    return AuthConfigResponse(
        auth_mode=settings.auth_mode,
        google_client_id=google_client_id,
    )


@router.post("/google", response_model=AuthSessionResponse)
async def login_with_google(
    body: GoogleLoginRequest,
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> AuthSessionResponse:
    session = await dependencies.auth_service.login_with_google(body.id_token)
    is_admin = dependencies.auth_service.is_admin(session.user)
    return auth_session_to_response(session, is_admin=is_admin)


@router.post("/dev-login", response_model=AuthSessionResponse)
async def login_dev_local(
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
    body: DevLoginRequest | None = None,
) -> AuthSessionResponse:
    login_request = body or DevLoginRequest()
    session = await dependencies.auth_service.login_dev_local(
        email=login_request.email,
        display_name=login_request.display_name,
    )
    is_admin = dependencies.auth_service.is_admin(session.user)
    return auth_session_to_response(session, is_admin=is_admin)


@router.get("/me", response_model=UserProfileResponse)
async def get_current_profile(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> UserProfileResponse:
    is_admin = dependencies.auth_service.is_admin(current_user)
    return user_profile_to_response(current_user, is_admin=is_admin)
