"""Google Cloud Storage PdfStorage adapter and storage factory."""

from __future__ import annotations

import asyncio
import logging
import re
from pathlib import Path, PurePosixPath
from typing import Any

from google.api_core import exceptions as gcp_exceptions
from google.auth import exceptions as gcp_auth_exceptions
from google.cloud import storage as gcs_storage
from requests import exceptions as requests_exceptions

from boardgamerules.batch.storage import (
    FAILED_DIR_NAME,
    INCOMING_DIR_NAME,
    PROCESSED_DIR_NAME,
    LocalPdfStorage,
    require_incoming_pdf_key,
)
from boardgamerules.domain.contracts import PdfStorage
from boardgamerules.domain.exceptions import DomainValidationError, StorageOperationError
from boardgamerules.domain.validators import require_non_blank, validate_safe_file_key

logger = logging.getLogger(__name__)


# CONCEPT: [System Design] Cloud-Native Blob Storage & Conditional Atomic Create
# Cloud Run containers wipe their local disk whenever they stop, so PDFs must live in a
# shared Google Cloud Storage bucket instead of a local folder. Passing if_generation_match=0
# tells GCS to reject the upload automatically if a file already exists at that path, matching
# the overwrite protection of local atomic links without needing a separate lock server.
class GcsPdfStorage(PdfStorage):
    def __init__(self, bucket_name: str, client: Any | None = None) -> None:
        validated_bucket = _validate_bucket_name(bucket_name)
        self._bucket_name = validated_bucket
        self._client = _create_gcs_client() if client is None else client
        self._bucket = self._client.bucket(validated_bucket)

    async def list_unprocessed_keys(self) -> tuple[str, ...]:
        return await asyncio.to_thread(self._list_incoming_pdf_keys)

    async def read_pdf_bytes(self, file_key: str) -> bytes:
        validate_safe_file_key(file_key)
        return await asyncio.to_thread(self._download_blob_bytes, file_key)

    async def save_incoming_pdf(self, file_key: str, pdf_bytes: bytes) -> None:
        if not pdf_bytes:
            raise DomainValidationError("pdf_bytes cannot be empty.")
        require_incoming_pdf_key(file_key)
        await asyncio.to_thread(self._upload_blob_atomically, file_key, pdf_bytes)
        logger.debug(
            "Saved incoming PDF object to GCS",
            extra={
                "bucket": self._bucket_name,
                "file_key": file_key,
                "byte_count": len(pdf_bytes),
            },
        )

    async def move_to_processed(self, file_key: str) -> None:
        await self._move_to_folder(file_key, PROCESSED_DIR_NAME)

    async def move_to_failed(self, file_key: str) -> None:
        await self._move_to_folder(file_key, FAILED_DIR_NAME)

    async def _move_to_folder(self, file_key: str, target_folder: str) -> None:
        validate_safe_file_key(file_key)
        destination_key = _build_destination_key(file_key, target_folder)
        await asyncio.to_thread(self._move_blob, file_key, destination_key)
        logger.debug(
            "Moved PDF object in GCS",
            extra={
                "bucket": self._bucket_name,
                "file_key": file_key,
                "destination_folder": target_folder,
            },
        )

    def _list_incoming_pdf_keys(self) -> tuple[str, ...]:
        try:
            blobs = self._client.list_blobs(
                self._bucket_name,
                prefix=f"{INCOMING_DIR_NAME}/",
                delimiter="/",
            )
            keys = [blob.name for blob in blobs if _is_incoming_pdf_blob(blob.name)]
            keys.sort()
            return tuple(keys)
        except _GCS_TRANSPORT_ERRORS as exc:
            raise StorageOperationError(
                f"Failed to list incoming PDFs in GCS bucket '{self._bucket_name}': {exc}"
            ) from exc

    def _download_blob_bytes(self, file_key: str) -> bytes:
        try:
            return bytes(self._bucket.blob(file_key).download_as_bytes())
        except gcp_exceptions.NotFound as exc:
            raise StorageOperationError(f"PDF file '{file_key}' does not exist.") from exc
        except _GCS_TRANSPORT_ERRORS as exc:
            raise StorageOperationError(
                f"Failed to read PDF '{file_key}' from GCS bucket '{self._bucket_name}': {exc}"
            ) from exc

    def _upload_blob_atomically(self, file_key: str, pdf_bytes: bytes) -> None:
        try:
            blob = self._bucket.blob(file_key)
            blob.upload_from_string(
                pdf_bytes,
                content_type="application/pdf",
                if_generation_match=0,
            )
        except gcp_exceptions.PreconditionFailed as exc:
            raise StorageOperationError(f"PDF file '{file_key}' already exists.") from exc
        except _GCS_TRANSPORT_ERRORS as exc:
            raise StorageOperationError(
                f"Failed to write PDF '{file_key}' to GCS bucket '{self._bucket_name}': {exc}"
            ) from exc

    def _move_blob(self, file_key: str, destination_key: str) -> None:
        try:
            source_blob = self._bucket.blob(file_key)
            if file_key == destination_key:
                if not source_blob.exists():
                    raise StorageOperationError(f"Cannot move missing PDF file '{file_key}'.")
                return
            self._bucket.copy_blob(source_blob, self._bucket, destination_key)
            source_blob.delete()
        except gcp_exceptions.NotFound as exc:
            raise StorageOperationError(f"Cannot move missing PDF file '{file_key}'.") from exc
        except _GCS_TRANSPORT_ERRORS as exc:
            raise StorageOperationError(
                f"Failed to move PDF '{file_key}' to '{destination_key}' in GCS: {exc}"
            ) from exc


def create_pdf_storage(
    *,
    base_dir: Path,
    gcs_bucket: str | None = None,
    gcs_client: Any | None = None,
) -> PdfStorage:
    cleaned_bucket = gcs_bucket.strip() if gcs_bucket else ""
    if cleaned_bucket:
        return GcsPdfStorage(bucket_name=cleaned_bucket, client=gcs_client)
    return LocalPdfStorage(base_dir=base_dir)


_GCS_BUCKET_NAME_PATTERN = re.compile(r"^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$")
_GCS_TRANSPORT_ERRORS = (
    gcp_exceptions.GoogleAPIError,
    gcp_exceptions.RetryError,
    gcp_auth_exceptions.GoogleAuthError,
    requests_exceptions.RequestException,
)


def _create_gcs_client() -> Any:
    try:
        return gcs_storage.Client()
    except _GCS_TRANSPORT_ERRORS as exc:
        raise StorageOperationError(f"Failed to initialize GCS client: {exc}") from exc


def _validate_bucket_name(bucket_name: str) -> str:
    require_non_blank(bucket_name, "bucket_name")
    cleaned = bucket_name.strip()
    if cleaned.startswith("gs://"):
        raise DomainValidationError(
            "bucket_name must be the bare GCS bucket name without a 'gs://' prefix."
        )
    if ".." in cleaned or not _GCS_BUCKET_NAME_PATTERN.match(cleaned):
        raise DomainValidationError(
            f"Invalid GCS bucket_name '{cleaned}': must be 3-63 lowercase letters, "
            "digits, dots, hyphens, or underscores."
        )
    return cleaned


def _is_incoming_pdf_blob(blob_name: object) -> bool:
    if not isinstance(blob_name, str) or not blob_name:
        return False
    parts = PurePosixPath(blob_name).parts
    return len(parts) == 2 and parts[0] == INCOMING_DIR_NAME and parts[1].lower().endswith(".pdf")


def _build_destination_key(file_key: str, target_folder: str) -> str:
    filename = PurePosixPath(file_key).name
    return f"{target_folder}/{filename}"
