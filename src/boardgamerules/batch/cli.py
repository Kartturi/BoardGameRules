"""Stateless CLI entry point for single-run (Cloud Run Jobs) or polling batch PDF ingestion."""

from __future__ import annotations

import argparse
import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from pathlib import Path

from qdrant_client import AsyncQdrantClient

from boardgamerules.batch.ingestor import (
    BatchIngestionDependencies,
    BatchIngestionResult,
    PdfBatchIngestor,
)
from boardgamerules.batch.storage import LocalPdfStorage
from boardgamerules.config import PROJECT_ROOT
from boardgamerules.db.mongo import open_nosql_repository
from boardgamerules.domain.contracts import NoSqlRepository
from boardgamerules.logging_config import configure_logging
from boardgamerules.rag.config import (
    RagSettings,
    create_embedding_provider_from_settings,
    create_qdrant_client_from_settings,
)
from boardgamerules.rag.qdrant_engine import QdrantRagEngine

_DEFAULT_RULEBOOKS_DIR = PROJECT_ROOT / "data" / "rulebooks"
logger = logging.getLogger(__name__)


def main(argv: Sequence[str] | None = None) -> int:
    configure_logging()
    args = parse_batch_cli_args(argv)
    asyncio.run(run_batch_worker(base_dir=args.base_dir, poll_interval=args.poll_interval))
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
        "--poll-interval",
        type=float,
        default=0.0,
        help="If > 0, poll incoming/ every N seconds instead of exiting after one pass.",
    )
    return parser.parse_args(argv)


async def run_batch_worker(
    base_dir: Path,
    poll_interval: float,
) -> BatchIngestionResult:
    logger.info(
        "Starting PDF batch worker",
        extra={"base_dir": str(base_dir), "poll_interval_seconds": poll_interval},
    )
    while True:
        try:
            result = await run_batch_once(base_dir=base_dir)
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
) -> BatchIngestionResult:
    resolved_settings = settings or RagSettings.from_env()
    qdrant_client = create_qdrant_client_from_settings(resolved_settings)
    try:
        async with open_database(resolved_settings) as database:
            rag_engine = _create_rag_engine(resolved_settings, qdrant_client)
            ingestor = _create_ingestor(base_dir, database, rag_engine)
            return await ingestor.run_once()
    finally:
        await qdrant_client.close()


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
    base_dir: Path,
    database: NoSqlRepository,
    rag_engine: QdrantRagEngine,
) -> PdfBatchIngestor:
    return PdfBatchIngestor(
        BatchIngestionDependencies(
            storage=LocalPdfStorage(base_dir=base_dir),
            pending_repo=database,
            manual_repo=database,
            rag_engine=rag_engine,
        )
    )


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
