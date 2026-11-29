"""Administrator routes for uploading PDF rulebooks into the pending ingestion queue."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, Request, status
from starlette.datastructures import FormData
from starlette.datastructures import UploadFile as StarletteUploadFile

from boardgamerules.api.dependencies import (
    AppDependencies,
    get_dependencies,
    require_admin_user,
)
from boardgamerules.api.schemas import (
    PendingPdfListResponse,
    PendingPdfResponse,
    pending_pdf_to_response,
)
from boardgamerules.api.upload import read_upload_bytes_bounded
from boardgamerules.domain.exceptions import DomainValidationError

_ADMIN_MANUALS_PREFIX = "/api/v1/admin/manuals"
_UPLOAD_ROUTE_SUFFIX = "/upload"
UPLOAD_MANUAL_PATH = f"{_ADMIN_MANUALS_PREFIX}{_UPLOAD_ROUTE_SUFFIX}"

router = APIRouter(
    prefix=_ADMIN_MANUALS_PREFIX,
    tags=["admin"],
    dependencies=[Depends(require_admin_user)],
)


@router.post(
    _UPLOAD_ROUTE_SUFFIX,
    response_model=PendingPdfResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def upload_pending_manual_pdf(
    request: Request,
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> PendingPdfResponse:
    parsed = await _parse_manual_upload_form(
        request,
        max_pdf_bytes=dependencies.settings.max_upload_pdf_bytes,
    )
    pending = await dependencies.upload_service.queue_uploaded_pdf(
        game_title=parsed.game_title,
        edition=parsed.edition,
        pdf_bytes=parsed.pdf_bytes,
    )
    return pending_pdf_to_response(pending)


@router.get("/pending", response_model=PendingPdfListResponse)
async def list_pending_manual_uploads(
    dependencies: Annotated[AppDependencies, Depends(get_dependencies)],
) -> PendingPdfListResponse:
    items = await dependencies.pending_repo.list_pending_pdfs()
    return PendingPdfListResponse(items=[pending_pdf_to_response(item) for item in items])


@dataclass(frozen=True)
class _ParsedManualUpload:
    game_title: str
    edition: str
    pdf_bytes: bytes


async def _parse_manual_upload_form(
    request: Request,
    *,
    max_pdf_bytes: int,
) -> _ParsedManualUpload:
    # Parse multipart data manually inside the handler so router-level admin auth runs first
    # and unauthenticated callers cannot spool large uploads into temporary storage.
    form = await request.form()
    try:
        raw_file = _extract_upload_file(form)
        game_title = _extract_required_form_str(form, "game_title")
        edition = _extract_optional_form_str(form, "edition", default="standard")
        pdf_bytes = await read_upload_bytes_bounded(raw_file, max_bytes=max_pdf_bytes)
        return _ParsedManualUpload(
            game_title=game_title,
            edition=edition,
            pdf_bytes=pdf_bytes,
        )
    finally:
        await form.close()


def _extract_upload_file(form: FormData) -> StarletteUploadFile:
    raw_file = form.get("file")
    if not isinstance(raw_file, StarletteUploadFile):
        raise DomainValidationError("Multipart field 'file' must be an uploaded PDF file.")
    return raw_file


def _extract_required_form_str(form: FormData, field_name: str) -> str:
    value = form.get(field_name)
    if not isinstance(value, str):
        raise DomainValidationError(f"Multipart field '{field_name}' is required.")
    return value


def _extract_optional_form_str(form: FormData, field_name: str, *, default: str) -> str:
    value = form.get(field_name, default)
    if not isinstance(value, str):
        raise DomainValidationError(f"Multipart field '{field_name}' must be text.")
    return value
