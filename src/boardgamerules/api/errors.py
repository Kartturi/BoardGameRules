"""Centralized FastAPI exception handlers mapping domain failures to safe HTTP responses."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from boardgamerules.api.upload import PayloadTooLargeError
from boardgamerules.domain.exceptions import (
    AiGenerationError,
    AuthenticationError,
    AuthorizationError,
    AuthProviderUnavailableError,
    DomainValidationError,
    ExternalRuleFetchError,
    HistoryEntryNotFoundError,
    ManualNotFoundError,
    RagIngestionError,
    RulebookNotFoundError,
    StorageOperationError,
    UnknownGameError,
)

logger = logging.getLogger(__name__)


# CONCEPT: [Design Pattern] Exception Shielding & Safe Error Mapping
# Translating internal domain exceptions into clean, standardized HTTP status codes
# at a single boundary prevents stack traces, database schema names, and upstream vendor
# details from leaking to external API clients.
def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(DomainValidationError, _handle_validation_error)
    app.add_exception_handler(AuthenticationError, _handle_authentication_error)
    app.add_exception_handler(AuthorizationError, _handle_authorization_error)
    app.add_exception_handler(HistoryEntryNotFoundError, _handle_not_found_error)
    app.add_exception_handler(ManualNotFoundError, _handle_not_found_error)
    app.add_exception_handler(RulebookNotFoundError, _handle_not_found_error)
    app.add_exception_handler(UnknownGameError, _handle_not_found_error)
    app.add_exception_handler(PayloadTooLargeError, _handle_payload_too_large)
    app.add_exception_handler(AiGenerationError, _handle_upstream_error)
    app.add_exception_handler(ExternalRuleFetchError, _handle_upstream_error)
    app.add_exception_handler(AuthProviderUnavailableError, _handle_auth_provider_unavailable)
    app.add_exception_handler(RagIngestionError, _handle_storage_error)
    app.add_exception_handler(StorageOperationError, _handle_storage_error)
    app.add_exception_handler(Exception, _handle_unexpected_error)


async def _handle_validation_error(_: Request, exc: DomainValidationError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc)})


async def _handle_authentication_error(_: Request, exc: AuthenticationError) -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content={"detail": str(exc)},
        headers={"WWW-Authenticate": "Bearer"},
    )


async def _handle_authorization_error(_: Request, exc: AuthorizationError) -> JSONResponse:
    return JSONResponse(status_code=403, content={"detail": str(exc)})


async def _handle_not_found_error(
    _: Request,
    exc: HistoryEntryNotFoundError | ManualNotFoundError | RulebookNotFoundError | UnknownGameError,
) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": str(exc)})


async def _handle_payload_too_large(_: Request, exc: PayloadTooLargeError) -> JSONResponse:
    return JSONResponse(status_code=413, content={"detail": str(exc)})


async def _handle_upstream_error(request: Request, exc: Exception) -> JSONResponse:
    return _build_server_error_response(
        request,
        exc,
        status_code=502,
        log_message="Upstream AI or rulebook fetch failure",
        public_detail="Upstream AI or rulebook service is temporarily unavailable.",
    )


async def _handle_auth_provider_unavailable(request: Request, exc: Exception) -> JSONResponse:
    return _build_server_error_response(
        request,
        exc,
        status_code=503,
        log_message="Authentication provider unavailable",
        public_detail="Authentication provider is temporarily unavailable.",
    )


async def _handle_storage_error(request: Request, exc: Exception) -> JSONResponse:
    return _build_server_error_response(
        request,
        exc,
        status_code=503,
        log_message="Storage or RAG backend failure",
        public_detail="Storage or indexing backend is temporarily unavailable.",
    )


async def _handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
    return _build_server_error_response(
        request,
        exc,
        status_code=500,
        log_message="Unhandled API exception",
        public_detail="An unexpected internal error occurred.",
    )


def _build_server_error_response(
    request: Request,
    exc: Exception,
    *,
    status_code: int,
    log_message: str,
    public_detail: str,
) -> JSONResponse:
    logger.exception(
        log_message,
        extra={"path": request.url.path, "error_type": type(exc).__name__},
    )
    return JSONResponse(status_code=status_code, content={"detail": public_detail})
