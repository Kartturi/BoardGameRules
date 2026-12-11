"""Authenticated user saved history routes scoped strictly to the logged-in user."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status

from boardgamerules.api.dependencies import (
    AppDependencies,
    get_current_user,
    get_dependencies,
)
from boardgamerules.api.schemas import (
    SavedUserEntryResponse,
    SaveUserEntryBody,
    UserHistoryListResponse,
    build_save_user_entry_request,
    history_entry_to_response,
)
from boardgamerules.domain.user import UserProfile

# CONCEPT: [System Design] Tenant Isolation & User-Scoped Resource Access
# History entries are strictly scoped to the verified caller session, preventing users
# from accessing or modifying other players' search queries and saved rulebook answers.
router = APIRouter(
    prefix="/api/v1/history",
    tags=["history"],
    dependencies=[Depends(get_current_user)],
)


@router.get("", response_model=UserHistoryListResponse)
async def list_current_user_history(
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> UserHistoryListResponse:
    entries = await dependencies.orchestrator.list_user_history(current_user.user_id)
    return UserHistoryListResponse(entries=[history_entry_to_response(entry) for entry in entries])


@router.post("", response_model=SavedUserEntryResponse, status_code=status.HTTP_201_CREATED)
async def save_current_user_entry(
    body: SaveUserEntryBody,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> SavedUserEntryResponse:
    request = build_save_user_entry_request(body, user_id=current_user.user_id)
    saved = await dependencies.orchestrator.save_user_entry(request)
    return history_entry_to_response(saved)


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_current_user_entry(
    entry_id: str,
    current_user: Annotated[UserProfile, Depends(get_current_user)],
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> Response:
    await dependencies.orchestrator.delete_user_entry(current_user.user_id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
