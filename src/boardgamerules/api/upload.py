"""Admin PDF upload service and ASGI body-size guardrail for the ingestion queue."""

from __future__ import annotations

import logging
import uuid
from typing import Protocol

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from boardgamerules.domain.contracts import PdfStorage, PendingPdfRepository
from boardgamerules.domain.enums import PendingPdfStatus
from boardgamerules.domain.exceptions import BoardGameRulesError, DomainValidationError
from boardgamerules.domain.manual import PendingPdfManual
from boardgamerules.domain.validators import (
    compute_pdf_sha256,
    normalize_game_id,
    require_non_blank,
)

_PDF_MAGIC_PREFIX = b"%PDF-"
_MAX_GAME_TITLE_LENGTH = 200
_MAX_EDITION_LENGTH = 100
_MULTIPART_OVERHEAD_BYTES = 1024 * 1024
_UPLOAD_READ_CHUNK_BYTES = 64 * 1024
_PAYLOAD_TOO_LARGE_MESSAGE = "Uploaded file exceeds maximum allowed size."
logger = logging.getLogger(__name__)


class PayloadTooLargeError(BoardGameRulesError):
    pass


class AsyncByteReader(Protocol):
    async def read(self, size: int = -1) -> bytes: ...


# CONCEPT: [System Design] File Header Check & Server-Generated Storage Keys
# Verifying that uploaded bytes begin with the real "%PDF-" file header catches disguised files
# early, and creating our own random storage filename (ignoring the user's original filename)
# prevents path-traversal attacks and filename collisions in the ingestion folder.
class ManualUploadService:
    def __init__(
        self,
        pdf_storage: PdfStorage,
        pending_repo: PendingPdfRepository,
        *,
        max_upload_pdf_bytes: int,
    ) -> None:
        self._pdf_storage = pdf_storage
        self._pending_repo = pending_repo
        self._max_upload_pdf_bytes = max_upload_pdf_bytes

    async def queue_uploaded_pdf(
        self,
        *,
        game_title: str,
        edition: str,
        pdf_bytes: bytes,
    ) -> PendingPdfManual:
        pending = self._build_pending_manual(game_title, edition, pdf_bytes)
        await self._persist_pending_manual(pending, pdf_bytes)
        self._log_queued_upload(pending, len(pdf_bytes))
        return pending

    def _build_pending_manual(
        self,
        game_title: str,
        edition: str,
        pdf_bytes: bytes,
    ) -> PendingPdfManual:
        clean_title = _validate_text_field(game_title, "game_title", _MAX_GAME_TITLE_LENGTH)
        clean_edition = _validate_text_field(edition, "edition", _MAX_EDITION_LENGTH)
        self._validate_pdf_bytes(pdf_bytes)

        game_id = normalize_game_id(clean_title)
        file_key = f"incoming/{game_id}-{uuid.uuid4().hex[:8]}.pdf"
        return PendingPdfManual(
            pending_id=f"pdf-{uuid.uuid4().hex[:12]}",
            file_key=file_key,
            game_title=clean_title,
            edition=clean_edition,
            content_sha256=compute_pdf_sha256(pdf_bytes),
            status=PendingPdfStatus.PENDING,
        )

    async def _persist_pending_manual(
        self,
        pending: PendingPdfManual,
        pdf_bytes: bytes,
    ) -> None:
        await self._pending_repo.save_pending_pdf(pending)
        try:
            await self._pdf_storage.save_incoming_pdf(pending.file_key, pdf_bytes)
        except Exception as exc:
            await self._mark_upload_failed(pending, f"Storage write failed: {type(exc).__name__}")
            raise

    def _log_queued_upload(self, pending: PendingPdfManual, byte_count: int) -> None:
        logger.info(
            "Queued uploaded PDF manual for batch ingestion",
            extra={
                "game_id": normalize_game_id(pending.game_title),
                "file_key": pending.file_key,
                "byte_count": byte_count,
            },
        )

    def _validate_pdf_bytes(self, pdf_bytes: bytes) -> None:
        if not pdf_bytes:
            raise DomainValidationError("Uploaded PDF file cannot be empty.")
        if len(pdf_bytes) > self._max_upload_pdf_bytes:
            raise PayloadTooLargeError(_PAYLOAD_TOO_LARGE_MESSAGE)
        if not pdf_bytes.startswith(_PDF_MAGIC_PREFIX):
            raise DomainValidationError("Uploaded file is not a valid PDF document.")

    async def _mark_upload_failed(self, pending: PendingPdfManual, reason: str) -> None:
        try:
            await self._pending_repo.save_pending_pdf(pending.mark_failed(reason))
        except Exception:
            logger.exception(
                "Failed to update pending PDF record after storage failure",
                extra={"file_key": pending.file_key},
            )


# CONCEPT: [System Design] Streaming Upload Size Limit
# Checking Content-Length and counting incoming bytes as the upload arrives lets the server
# stop oversized files immediately with HTTP 413, before they can fill up server memory or
# temporary disk space.
class UploadSizeLimitMiddleware:
    def __init__(
        self,
        app: ASGIApp,
        *,
        upload_path: str,
        max_pdf_bytes: int,
        multipart_overhead_bytes: int = _MULTIPART_OVERHEAD_BYTES,
    ) -> None:
        self._app = app
        self._upload_path = upload_path.rstrip("/")
        self._max_request_bytes = max_pdf_bytes + multipart_overhead_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self._is_guarded_upload_request(scope):
            await self._app(scope, receive, send)
            return

        if self._is_content_length_exceeded(scope):
            await _send_payload_too_large(scope, receive, send)
            return

        await self._forward_with_streaming_guard(scope, receive, send)

    def _is_content_length_exceeded(self, scope: Scope) -> bool:
        content_length = _parse_max_content_length(scope)
        return content_length is not None and content_length > self._max_request_bytes

    async def _forward_with_streaming_guard(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
    ) -> None:
        received_bytes = 0
        response_started = False

        async def guarded_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        async def guarded_receive() -> Message:
            nonlocal received_bytes
            message = await receive()
            if message["type"] == "http.request":
                received_bytes += len(message.get("body", b""))
                if received_bytes > self._max_request_bytes:
                    raise PayloadTooLargeError(_PAYLOAD_TOO_LARGE_MESSAGE)
            return message

        try:
            await self._app(scope, guarded_receive, guarded_send)
        except PayloadTooLargeError:
            if not response_started:
                await _send_payload_too_large(scope, receive, send)

    def _is_guarded_upload_request(self, scope: Scope) -> bool:
        request_path = str(scope.get("path") or "").rstrip("/")
        method = str(scope.get("method") or "POST").upper()
        return scope["type"] == "http" and method == "POST" and request_path == self._upload_path


async def read_upload_bytes_bounded(upload_file: AsyncByteReader, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total_bytes = 0
    while True:
        chunk = await upload_file.read(_UPLOAD_READ_CHUNK_BYTES)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > max_bytes:
            raise PayloadTooLargeError(_PAYLOAD_TOO_LARGE_MESSAGE)
        chunks.append(chunk)
    return b"".join(chunks)


async def _send_payload_too_large(scope: Scope, receive: Receive, send: Send) -> None:
    response = JSONResponse(
        status_code=413,
        content={"detail": _PAYLOAD_TOO_LARGE_MESSAGE},
    )
    await response(scope, receive, send)


def _validate_text_field(value: str, field_name: str, max_length: int) -> str:
    require_non_blank(value, field_name)
    cleaned = value.strip()
    if len(cleaned) > max_length:
        raise DomainValidationError(f"{field_name} must be at most {max_length} characters.")
    return cleaned


def _parse_max_content_length(scope: Scope) -> int | None:
    headers: list[tuple[bytes, bytes]] = scope.get("headers", [])
    parsed_lengths: list[int] = []
    for key, value in headers:
        if key.lower() == b"content-length":
            try:
                parsed = int(value.decode("ascii"))
            except UnicodeDecodeError, ValueError:
                continue
            if parsed >= 0:
                parsed_lengths.append(parsed)
    # Use the largest valid value so duplicate Content-Length headers cannot bypass the size limit.
    return max(parsed_lengths) if parsed_lengths else None
