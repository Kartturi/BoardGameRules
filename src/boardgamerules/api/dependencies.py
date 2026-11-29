"""FastAPI dependency injection bundle and authentication guards."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from boardgamerules.api.auth import AuthService
from boardgamerules.api.config import ApiSettings
from boardgamerules.api.upload import ManualUploadService
from boardgamerules.domain.contracts import (
    GameManualRepository,
    PendingPdfRepository,
    RagEngine,
)
from boardgamerules.domain.exceptions import AuthenticationError, AuthorizationError
from boardgamerules.domain.user import UserProfile
from boardgamerules.orchestrator.service import RuleOrchestrator

_bearer_scheme = HTTPBearer(auto_error=False)


# CONCEPT: [Design Pattern] Parameter Object & Dependency Injection
# Bundling runtime services into an immutable container simplifies route signatures
# and lets tests swap the entire service graph with fast in-memory fakes in one step.
@dataclass(frozen=True)
class AppDependencies:
    settings: ApiSettings
    auth_service: AuthService
    orchestrator: RuleOrchestrator
    manual_repo: GameManualRepository
    pending_repo: PendingPdfRepository
    rag_engine: RagEngine
    upload_service: ManualUploadService


def get_dependencies(request: Request) -> AppDependencies:
    dependencies = getattr(request.app.state, "dependencies", None)
    if not isinstance(dependencies, AppDependencies):
        raise RuntimeError("Application dependencies are not initialized.")
    return dependencies


async def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> UserProfile:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AuthenticationError("Bearer authentication token is required.")
    return await dependencies.auth_service.get_authenticated_user(credentials.credentials)


async def require_admin_user(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> UserProfile:
    if not dependencies.auth_service.is_admin(current_user):
        raise AuthorizationError("Administrator privileges are required for this endpoint.")
    return current_user
