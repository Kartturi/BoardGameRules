"""Unit tests for the GcsPdfStorage adapter and create_pdf_storage factory."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from google.api_core import exceptions as gcp_exceptions
from google.auth import exceptions as gcp_auth_exceptions
from requests import exceptions as requests_exceptions

from boardgamerules.batch import GcsPdfStorage, LocalPdfStorage, create_pdf_storage
from boardgamerules.domain import DomainValidationError, PdfStorage, StorageOperationError


class _FakeBlob:
    def __init__(self, bucket: _FakeBucket, name: str) -> None:
        self._bucket = bucket
        self.name = name

    def download_as_bytes(self) -> bytes:
        if self._bucket.read_error is not None:
            raise self._bucket.read_error
        if self.name not in self._bucket.objects:
            raise gcp_exceptions.NotFound(f"No such object: {self.name}")
        return self._bucket.objects[self.name]

    def upload_from_string(
        self,
        data: bytes,
        *,
        content_type: str,
        if_generation_match: int,
    ) -> None:
        if self._bucket.write_error is not None:
            raise self._bucket.write_error
        if if_generation_match == 0 and self.name in self._bucket.objects:
            raise gcp_exceptions.PreconditionFailed("Object already exists")
        self._bucket.objects[self.name] = data
        self._bucket.uploaded_content_types[self.name] = content_type

    def exists(self) -> bool:
        return self.name in self._bucket.objects

    def delete(self) -> None:
        if self._bucket.delete_error is not None:
            raise self._bucket.delete_error
        if self.name not in self._bucket.objects:
            raise gcp_exceptions.NotFound(f"No such object: {self.name}")
        del self._bucket.objects[self.name]


class _FakeBucket:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.uploaded_content_types: dict[str, str] = {}
        self.read_error: Exception | None = None
        self.write_error: Exception | None = None
        self.delete_error: Exception | None = None

    def blob(self, name: str) -> _FakeBlob:
        return _FakeBlob(self, name)

    def copy_blob(
        self,
        blob: _FakeBlob,
        destination_bucket: _FakeBucket,
        new_name: str,
    ) -> _FakeBlob:
        if blob.name not in self.objects:
            raise gcp_exceptions.NotFound(f"No such object: {blob.name}")
        destination_bucket.objects[new_name] = self.objects[blob.name]
        return _FakeBlob(destination_bucket, new_name)


class _FakeGcsClient:
    def __init__(self) -> None:
        self.buckets: dict[str, _FakeBucket] = {}
        self.last_list_call: dict[str, Any] | None = None

    def bucket(self, name: str) -> _FakeBucket:
        return self.buckets.setdefault(name, _FakeBucket())

    def list_blobs(
        self,
        bucket_name: str,
        *,
        prefix: str,
        delimiter: str,
    ) -> list[_FakeBlob]:
        self.last_list_call = {
            "bucket_name": bucket_name,
            "prefix": prefix,
            "delimiter": delimiter,
        }
        fake_bucket = self.bucket(bucket_name)
        return [
            _FakeBlob(fake_bucket, name) for name in fake_bucket.objects if name.startswith(prefix)
        ]


@pytest.mark.anyio
async def test_should_list_read_and_move_pdfs_to_processed_and_failed_in_gcs_storage() -> None:
    # Arrange
    client = _FakeGcsClient()
    bucket = client.bucket("boardgamerules-pdfs")
    bucket.objects["incoming/catan_rules.pdf"] = b"%PDF-1.7 catan"
    bucket.objects["incoming/WINGSPAN.PDF"] = b"%PDF-1.7 wingspan"
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=client)

    # Act
    keys = await storage.list_unprocessed_keys()
    catan_bytes = await storage.read_pdf_bytes("incoming/catan_rules.pdf")
    await storage.move_to_processed("incoming/catan_rules.pdf")
    await storage.move_to_failed("incoming/WINGSPAN.PDF")
    remaining = await storage.list_unprocessed_keys()

    # Assert
    assert isinstance(storage, PdfStorage)
    assert keys == ("incoming/WINGSPAN.PDF", "incoming/catan_rules.pdf")
    assert client.last_list_call == {
        "bucket_name": "boardgamerules-pdfs",
        "prefix": "incoming/",
        "delimiter": "/",
    }
    assert catan_bytes == b"%PDF-1.7 catan"
    assert remaining == ()
    assert bucket.objects["processed/catan_rules.pdf"] == b"%PDF-1.7 catan"
    assert bucket.objects["failed/WINGSPAN.PDF"] == b"%PDF-1.7 wingspan"
    assert "incoming/catan_rules.pdf" not in bucket.objects
    assert "incoming/WINGSPAN.PDF" not in bucket.objects


@pytest.mark.anyio
async def test_should_filter_non_pdf_nested_and_placeholder_blobs_when_listing_gcs_keys() -> None:
    # Arrange
    client = _FakeGcsClient()
    bucket = client.bucket("boardgamerules-pdfs")
    bucket.objects["incoming/"] = b""
    bucket.objects["incoming/notes.txt"] = b"ignore"
    bucket.objects["incoming/nested/sub.pdf"] = b"%PDF-1.7 nested"
    bucket.objects["incoming/azul.pdf"] = b"%PDF-1.7 azul"
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=client)

    # Act
    keys = await storage.list_unprocessed_keys()

    # Assert
    assert keys == ("incoming/azul.pdf",)


@pytest.mark.parametrize(
    "invalid_bucket",
    [
        "",
        "   ",
        "gs://boardgamerules-pdfs",
        "BoardGameRules",
        "ab",
        "bad..bucket",
        "bad/bucket",
    ],
)
def test_should_reject_invalid_bucket_names_in_gcs_storage(invalid_bucket: str) -> None:
    # Arrange / Act / Assert
    with pytest.raises(DomainValidationError):
        GcsPdfStorage(bucket_name=invalid_bucket, client=_FakeGcsClient())


@pytest.mark.anyio
async def test_should_reject_unsafe_file_keys_in_gcs_storage() -> None:
    # Arrange
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=_FakeGcsClient())

    # Act / Assert
    with pytest.raises(DomainValidationError):
        await storage.read_pdf_bytes("../secret.pdf")

    with pytest.raises(DomainValidationError):
        await storage.move_to_processed("incoming/../secret.pdf")


@pytest.mark.anyio
async def test_should_save_incoming_pdf_with_conditional_create_and_reject_overwrites() -> None:
    # Arrange
    client = _FakeGcsClient()
    bucket = client.bucket("boardgamerules-pdfs")
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=client)
    pdf_bytes = b"%PDF-1.7 sample rulebook"

    # Act
    await storage.save_incoming_pdf("incoming/catan-12345678.pdf", pdf_bytes)
    loaded = await storage.read_pdf_bytes("incoming/catan-12345678.pdf")

    # Assert
    assert loaded == pdf_bytes
    assert bucket.uploaded_content_types["incoming/catan-12345678.pdf"] == "application/pdf"

    with pytest.raises(StorageOperationError, match="already exists"):
        await storage.save_incoming_pdf("incoming/catan-12345678.pdf", pdf_bytes)

    with pytest.raises(DomainValidationError):
        await storage.save_incoming_pdf("incoming/catan.pdf", b"")

    with pytest.raises(DomainValidationError):
        await storage.save_incoming_pdf("processed/catan.pdf", pdf_bytes)

    with pytest.raises(DomainValidationError):
        await storage.save_incoming_pdf("incoming/sub/nested.pdf", pdf_bytes)


@pytest.mark.anyio
async def test_should_wrap_gcs_errors_as_storage_operation_error() -> None:
    # Arrange
    client = _FakeGcsClient()
    bucket = client.bucket("boardgamerules-pdfs")
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=client)

    # Act / Assert: NotFound on read & move
    with pytest.raises(StorageOperationError, match="does not exist"):
        await storage.read_pdf_bytes("incoming/missing.pdf")

    with pytest.raises(StorageOperationError, match="Cannot move missing"):
        await storage.move_to_processed("incoming/missing.pdf")

    # Assert: RetryError / GoogleAuthError / RequestException are wrapped cleanly
    bucket.read_error = gcp_exceptions.RetryError(
        "deadline exceeded", cause=RuntimeError("timeout")
    )
    with pytest.raises(StorageOperationError):
        await storage.read_pdf_bytes("incoming/any.pdf")
    bucket.read_error = None

    bucket.write_error = gcp_auth_exceptions.GoogleAuthError("invalid ADC credentials")
    with pytest.raises(StorageOperationError):
        await storage.save_incoming_pdf("incoming/any.pdf", b"%PDF-1.7 test")
    bucket.write_error = None

    bucket.objects["incoming/delete_fail.pdf"] = b"%PDF-1.7 test"
    bucket.delete_error = requests_exceptions.ConnectionError("socket reset")
    with pytest.raises(StorageOperationError):
        await storage.move_to_failed("incoming/delete_fail.pdf")


@pytest.mark.anyio
async def test_should_verify_existence_when_moving_gcs_blob_to_same_key() -> None:
    # Arrange
    client = _FakeGcsClient()
    bucket = client.bucket("boardgamerules-pdfs")
    bucket.objects["processed/catan.pdf"] = b"%PDF-1.7 catan"
    storage = GcsPdfStorage(bucket_name="boardgamerules-pdfs", client=client)

    # Act
    await storage.move_to_processed("processed/catan.pdf")

    # Assert
    assert bucket.objects["processed/catan.pdf"] == b"%PDF-1.7 catan"
    with pytest.raises(StorageOperationError, match="Cannot move missing"):
        await storage.move_to_processed("processed/missing.pdf")


def test_should_select_gcs_or_local_storage_when_calling_create_pdf_storage(tmp_path: Path) -> None:
    # Arrange
    fake_client = _FakeGcsClient()

    # Act
    local_storage = create_pdf_storage(base_dir=tmp_path, gcs_bucket="  ")
    gcs_storage_instance = create_pdf_storage(
        base_dir=tmp_path,
        gcs_bucket="boardgamerules-pdfs",
        gcs_client=fake_client,
    )

    # Assert
    assert isinstance(local_storage, LocalPdfStorage)
    assert isinstance(gcs_storage_instance, GcsPdfStorage)
