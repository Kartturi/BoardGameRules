"""Stateless CLI entry point for single-run (Cloud Run Jobs) or polling batch PDF ingestion."""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from pathlib import Path

from qdrant_client import AsyncQdrantClient

from boardgamerules.batch.gcs_storage import create_pdf_storage
from boardgamerules.batch.ingestor import (
    BatchIngestionDependencies,
    BatchIngestionResult,
    PdfBatchIngestor,
)
from boardgamerules.config import PROJECT_ROOT, BaseAppSettings, OptionalStr
from boardgamerules.db.mongo import open_nosql_repository
from boardgamerules.domain.contracts import NoSqlRepository
from boardgamerules.domain.exceptions import DomainValidationError
from boardgamerules.logging_config import configure_logging
from boardgamerules.rag.config import (
    RagSettings,
    create_embedding_provider_from_settings,
    create_qdrant_client_from_settings,
)
from boardgamerules.rag.qdrant_engine import QdrantRagEngine

_DEFAULT_RULEBOOKS_DIR = PROJECT_ROOT / "data" / "rulebooks"
_CLOUD_RUN_JOB_ENV_KEY = "CLOUD_RUN_JOB"
logger = logging.getLogger(__name__)


class BatchStorageSettings(BaseAppSettings):
    gcs_rulebooks_bucket: OptionalStr = None


def main(argv: Sequence[str] | None = None) -> int:
    configure_logging()
    args = parse_batch_cli_args(argv)
    asyncio.run(
        run_batch_worker(
            base_dir=args.base_dir,
            poll_interval=args.poll_interval,
            gcs_bucket=args.gcs_bucket,
        )
    )
    return 0


def parse_batch_cli_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Ingest PDF rulebooks from incoming/ into Qdrant and NoSQL storage."
    )
    parser.add_argument(
        "--base-dir",
        type=Path,
        default=_DEFAULT_RULEBOOKS_DIR,
        help="Base rulebooks directory containing incoming/, processed/, and failed/.",
    )
    parser.add_argument(
        "--gcs-bucket",
        type=str,
        default=None,
        help="Optional GCS bucket name (overrides GCS_RULEBOOKS_BUCKET and --base-dir).",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=0.0,
        help="If > 0, poll incoming/ every N seconds instead of exiting after one pass.",
    )
    return parser.parse_args(argv)


async def run_batch_worker(
    base_dir: Path,
    poll_interval: float,
    gcs_bucket: str | None = None,
) -> BatchIngestionResult:
    resolved_bucket = _clean_optional_bucket(gcs_bucket)
    logger.info(
        "Starting PDF batch worker",
        extra={
            "storage_backend": "gcs" if resolved_bucket else "local",
            "base_dir": str(base_dir),
            "poll_interval_seconds": poll_interval,
        },
    )
    while True:
        try:
            result = await run_batch_once(base_dir=base_dir, gcs_bucket=resolved_bucket)
        except Exception:
            if poll_interval <= 0.0:
                raise
            logger.exception(
                "Batch ingestion pass failed; retrying after poll interval",
                extra={"poll_interval_seconds": poll_interval},
            )
            await asyncio.sleep(poll_interval)
            continue

        _log_batch_result(result)
        if poll_interval <= 0.0:
            return result
        await asyncio.sleep(poll_interval)


async def run_batch_once(
    base_dir: Path = _DEFAULT_RULEBOOKS_DIR,
    settings: RagSettings | None = None,
    gcs_bucket: str | None = None,
    storage_settings: BatchStorageSettings | None = None,
) -> BatchIngestionResult:
    resolved_settings = settings or RagSettings.from_env()
    resolved_gcs_bucket = _resolve_gcs_bucket(
        gcs_bucket=gcs_bucket,
        storage_settings=storage_settings,
        load_env=(settings is None),
    )
    assert_safe_cloud_run_job_config(resolved_settings, resolved_gcs_bucket)
    qdrant_client = create_qdrant_client_from_settings(resolved_settings)
    try:
        async with open_database(resolved_settings) as database:
            rag_engine = _create_rag_engine(resolved_settings, qdrant_client)
            ingestor = _create_ingestor(
                base_dir=base_dir,
                gcs_bucket=resolved_gcs_bucket,
                database=database,
                rag_engine=rag_engine,
            )
            return await ingestor.run_once()
    finally:
        await qdrant_client.close()


def assert_safe_cloud_run_job_config(
    settings: RagSettings,
    gcs_bucket: str | None,
    environ: Mapping[str, str] | None = None,
) -> None:
    runtime_env = os.environ if environ is None else environ
    if not runtime_env.get(_CLOUD_RUN_JOB_ENV_KEY):
        return
    if not _clean_optional_bucket(gcs_bucket):
        raise DomainValidationError(
            "GCS_RULEBOOKS_BUCKET or --gcs-bucket is required in Cloud Run Jobs (CLOUD_RUN_JOB)."
        )
    if not settings.mongodb_uri or not settings.mongodb_database:
        raise DomainValidationError(
            "MONGODB_URI and MONGODB_DATABASE are required in Cloud Run Jobs (CLOUD_RUN_JOB)."
        )
    if not settings.use_vertexai and not settings.gemini_api_key:
        raise DomainValidationError(
            "Set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true in Cloud Run Jobs "
            "(CLOUD_RUN_JOB)."
        )


@asynccontextmanager
async def open_database(settings: RagSettings) -> AsyncIterator[NoSqlRepository]:
    async with open_nosql_repository(
        mongodb_uri=settings.mongodb_uri,
        mongodb_database=settings.mongodb_database,
    ) as repository:
        yield repository


def _create_rag_engine(
    settings: RagSettings,
    qdrant_client: AsyncQdrantClient,
) -> QdrantRagEngine:
    return QdrantRagEngine(
        client=qdrant_client,
        embedder=create_embedding_provider_from_settings(settings),
        collection_name=settings.qdrant_collection_name,
        vector_size=settings.qdrant_vector_size,
    )


def _create_ingestor(
    *,
    base_dir: Path,
    gcs_bucket: str | None,
    database: NoSqlRepository,
    rag_engine: QdrantRagEngine,
) -> PdfBatchIngestor:
    return PdfBatchIngestor(
        BatchIngestionDependencies(
            storage=create_pdf_storage(base_dir=base_dir, gcs_bucket=gcs_bucket),
            pending_repo=database,
            manual_repo=database,
            rag_engine=rag_engine,
        )
    )


def _resolve_gcs_bucket(
    *,
    gcs_bucket: str | None,
    storage_settings: BatchStorageSettings | None,
    load_env: bool,
) -> str | None:
    cleaned_cli = _clean_optional_bucket(gcs_bucket)
    if cleaned_cli is not None:
        return cleaned_cli
    if storage_settings is not None:
        return _clean_optional_bucket(storage_settings.gcs_rulebooks_bucket)
    if load_env:
        return _clean_optional_bucket(BatchStorageSettings.from_env().gcs_rulebooks_bucket)
    return None


def _clean_optional_bucket(raw_bucket: str | None) -> str | None:
    if raw_bucket is None:
        return None
    stripped = raw_bucket.strip()
    return stripped or None


def _log_batch_result(result: BatchIngestionResult) -> None:
    logger.info(
        "Batch ingestion pass completed",
        extra={
            "processed_count": len(result.processed_keys),
            "duplicates_skipped_count": len(result.skipped_duplicate_keys),
            "failed_count": len(result.failed_keys),
        },
    )


if __name__ == "__main__":
    raise SystemExit(main())
